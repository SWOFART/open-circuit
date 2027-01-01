//! Project-file input and persistence for the desktop shell.
//!
//! This module owns filesystem access and the active file path. The Engine owns
//! version-aware decoding and structural validation; the frontend receives only
//! validated document values.

use std::{
    fs::File,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

use open_circuit_engine::{
    ComponentSpec, Schematic, decode_project_json, validate_project_schematic,
};
use tempfile::NamedTempFile;

const PROJECT_EXTENSION: &str = "ocircuit";
const MAX_PROJECT_BYTES: u64 = 16 * 1024 * 1024;

/// The active project path is application state, never part of the schematic.
#[derive(Clone, Default)]
pub struct ProjectSession {
    path: Arc<Mutex<Option<PathBuf>>>,
    /// The project a restored recovery file came from. A restored document has no save path (a
    /// plain save must never overwrite the original project), but the next recovery file written
    /// for it still names where it came from, so a second crash is offered under the same name.
    recovery_source: Arc<Mutex<Option<PathBuf>>>,
}

impl ProjectSession {
    pub fn current_path(&self) -> Result<Option<PathBuf>, String> {
        self.path
            .lock()
            .map(|path| path.clone())
            .map_err(|_| "The project session is unavailable.".to_owned())
    }

    /// The project a recovery file is written for: the active path, or else the project that a
    /// restored recovery file came from.
    pub fn recovery_origin(&self) -> Result<Option<PathBuf>, String> {
        if let Some(path) = self.current_path()? {
            return Ok(Some(path));
        }
        self.recovery_source
            .lock()
            .map(|source| source.clone())
            .map_err(|_| "The project session is unavailable.".to_owned())
    }

    /// Forgets the active path and the recovery source: a new document, or an example.
    pub fn clear_path(&self) -> Result<(), String> {
        self.clear_path_keeping(None)
    }

    /// Forgets the active path and sets the project that recovery files name (a restored
    /// document: no save path, but a known origin).
    pub fn clear_path_keeping(&self, recovery_source: Option<PathBuf>) -> Result<(), String> {
        let mut path = self
            .path
            .lock()
            .map_err(|_| "The project session is unavailable.".to_owned())?;
        let mut source = self
            .recovery_source
            .lock()
            .map_err(|_| "The project session is unavailable.".to_owned())?;
        *path = None;
        *source = recovery_source;
        Ok(())
    }

    pub fn set_path(&self, next_path: PathBuf) -> Result<(), String> {
        let mut path = self
            .path
            .lock()
            .map_err(|_| "The project session is unavailable.".to_owned())?;
        *path = Some(next_path);
        Ok(())
    }

    /// Replaces the active path only after the selected file has been fully read
    /// and validated. A failed open leaves the current project location intact.
    pub fn load(&self, path: &Path) -> Result<Schematic, String> {
        self.load_with(path, false)
    }

    /// Like `load`, but with `assignment_open` true a file with distributed supply terminals,
    /// rails or documentation beyond designators is refused before the active path changes.
    pub fn load_with(&self, path: &Path, assignment_open: bool) -> Result<Schematic, String> {
        let schematic = prepare_open_project(read_project_file(path)?, assignment_open)?;
        let mut active_path = self
            .path
            .lock()
            .map_err(|_| "The project session is unavailable.".to_owned())?;
        *active_path = Some(path.to_path_buf());
        Ok(schematic)
    }

    /// Updates the active path only after the complete save has succeeded.
    pub fn save_to(&self, path: &Path, schematic: &Schematic) -> Result<PathBuf, String> {
        let saved_path = write_project_file(path, schematic)?;
        let mut active_path = self
            .path
            .lock()
            .map_err(|_| "The project session is unavailable.".to_owned())?;
        *active_path = Some(saved_path.clone());
        Ok(saved_path)
    }
}

/// Applies the same assignment restrictions to every replacement project.
pub(crate) fn prepare_open_project(
    mut schematic: Schematic,
    assignment_open: bool,
) -> Result<Schematic, String> {
    if assignment_open {
        if schematic.components.iter().any(|component| {
            matches!(
                component,
                ComponentSpec::ControlCoil { .. }
                    | ComponentSpec::TimeRelayCoil { .. }
                    | ComponentSpec::DrivenContactNo { .. }
                    | ComponentSpec::DrivenContactNc { .. }
                    | ComponentSpec::DrivenContactChangeover { .. }
            )
        }) {
            return Err(
                "This project contains linked controls. Leave assignment mode to open it."
                    .to_owned(),
            );
        }
        if schematic.components.iter().any(|component| {
            matches!(
                component,
                open_circuit_engine::schematic::ComponentSpec::ThreePhaseSourceStar {
                    distributed_terminals: Some(_),
                    ..
                } | open_circuit_engine::schematic::ComponentSpec::ThreePhaseSourceDelta {
                    distributed_terminals: Some(_),
                    ..
                }
            )
        }) {
            return Err("This project contains distributed supply terminals. Leave assignment mode to open it.".to_owned());
        }
        if !schematic.rails.is_empty() {
            return Err(RAILS_IN_ASSIGNMENT.to_owned());
        }
        if !schematic.documentation.is_empty() {
            if !schematic.documentation.holds_only_designators() {
                return Err(DOCUMENTATION_IN_ASSIGNMENT.to_owned());
            }
            schematic.documentation = Default::default();
        }
    }
    Ok(schematic)
}

/// Why a project with documentation is not opened while an assignment is open.
pub const DOCUMENTATION_IN_ASSIGNMENT: &str = "This project contains wire numbers, terminals, notes, sheets or a title block, which assignments do not support. Leave assignment mode to open it.";

/// Why a project with DC rails is not opened while an assignment is open.
pub const RAILS_IN_ASSIGNMENT: &str = "This project contains DC rails, which assignments do not support. Leave assignment mode to open it.";

/// Reads supported `.ocircuit` versions and returns a normalized v4 schematic.
///
/// Electrically incomplete schematics remain valid documents; this validates
/// structure and parameter domains without compiling or solving the circuit.
pub fn read_project_file(path: &Path) -> Result<Schematic, String> {
    require_project_extension(path)?;

    let file = File::open(path).map_err(|error| format!("Could not read project file: {error}"))?;
    if file
        .metadata()
        .map_err(|error| format!("Could not inspect project file: {error}"))?
        .len()
        > MAX_PROJECT_BYTES
    {
        return Err("Project file exceeds the 16 MiB size limit.".to_owned());
    }

    // Re-check after reading in case the file grew after its metadata was read.
    let mut bytes = Vec::new();
    file.take(MAX_PROJECT_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| format!("Could not read project file: {error}"))?;
    decode_project_bytes(&bytes)
}

pub(crate) fn decode_project_bytes(bytes: &[u8]) -> Result<Schematic, String> {
    if bytes.len() as u64 > MAX_PROJECT_BYTES {
        return Err("Project file exceeds the 16 MiB size limit.".to_owned());
    }

    decode_project_json(bytes).map_err(|error| error.to_string())
}

/// Writes a readable, deterministic JSON schematic by atomically replacing the
/// destination with a temporary file created in the same directory.
pub fn write_project_file(path: &Path, schematic: &Schematic) -> Result<PathBuf, String> {
    validate_project_schematic(schematic).map_err(|error| error.to_string())?;
    let path = normalize_save_path(path)?;
    let bytes = serde_json::to_vec_pretty(schematic)
        .map_err(|error| format!("Could not serialize project: {error}"))?;
    if bytes.len() as u64 > MAX_PROJECT_BYTES {
        return Err("Project file exceeds the 16 MiB size limit.".to_owned());
    }
    let parent = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));

    let mut temporary = NamedTempFile::new_in(parent)
        .map_err(|error| format!("Could not prepare a project save: {error}"))?;
    temporary
        .write_all(&bytes)
        .and_then(|()| temporary.write_all(b"\n"))
        .map_err(|error| format!("Could not write project file: {error}"))?;
    temporary
        .as_file()
        .sync_all()
        .map_err(|error| format!("Could not flush project file: {error}"))?;
    temporary
        .persist(&path)
        .map_err(|error| format!("Could not complete project save: {}", error.error))?;

    Ok(path)
}

fn require_project_extension(path: &Path) -> Result<(), String> {
    let extension = path.extension().and_then(|extension| extension.to_str());
    if extension.is_some_and(|extension| extension.eq_ignore_ascii_case(PROJECT_EXTENSION)) {
        Ok(())
    } else {
        Err("Open Circuit project files must use the .ocircuit extension.".to_owned())
    }
}

fn normalize_save_path(path: &Path) -> Result<PathBuf, String> {
    let extension = path.extension().and_then(|extension| extension.to_str());
    match extension {
        Some(extension) if extension.eq_ignore_ascii_case(PROJECT_EXTENSION) => {
            Ok(path.to_path_buf())
        }
        Some(_) => Err("Open Circuit project files must use the .ocircuit extension.".to_owned()),
        None => {
            let mut path = path.to_path_buf();
            path.set_extension(PROJECT_EXTENSION);
            Ok(path)
        }
    }
}

#[cfg(test)]
mod tests {
    use std::{fs, path::PathBuf};

    use open_circuit_engine::Schematic;

    use super::{
        DOCUMENTATION_IN_ASSIGNMENT, ProjectSession, RAILS_IN_ASSIGNMENT, read_project_file,
        write_project_file,
    };

    const DIVIDER: &str = include_str!("../../../tests/golden/stage-1-divider.schematic.json");

    fn divider() -> Schematic {
        serde_json::from_str(DIVIDER).expect("the canonical schematic should deserialize")
    }

    fn project_path(directory: &tempfile::TempDir, name: &str) -> PathBuf {
        directory.path().join(format!("{name}.ocircuit"))
    }

    #[test]
    fn a_restored_document_has_no_save_path_but_keeps_the_origin_for_recovery() {
        let session = ProjectSession::default();
        let original = PathBuf::from("C:/work/lab.ocircuit");
        session.set_path(original.clone()).unwrap();
        assert_eq!(session.recovery_origin().unwrap(), Some(original.clone()));

        // Restore: no path to save to, the original still named for the next recovery file.
        session.clear_path_keeping(Some(original.clone())).unwrap();
        assert_eq!(session.current_path().unwrap(), None);
        assert_eq!(session.recovery_origin().unwrap(), Some(original));

        // A save gives the document a path, which then wins.
        let saved = PathBuf::from("C:/work/copy.ocircuit");
        session.set_path(saved.clone()).unwrap();
        assert_eq!(session.recovery_origin().unwrap(), Some(saved));

        // A new document forgets both.
        session.clear_path().unwrap();
        assert_eq!(session.recovery_origin().unwrap(), None);
    }

    #[test]
    fn a_new_document_after_a_restore_forgets_the_origin() {
        let session = ProjectSession::default();
        session
            .clear_path_keeping(Some(PathBuf::from("C:/work/lab.ocircuit")))
            .unwrap();
        session.clear_path().unwrap();
        assert_eq!(session.recovery_origin().unwrap(), None);
    }

    #[test]
    fn distributed_supply_round_trips_and_is_refused_in_assignment_mode() {
        let directory = tempfile::tempdir().unwrap();
        let path = project_path(&directory, "supply");
        let request: serde_json::Value = serde_json::from_str(include_str!(
            "../../../tests/golden/stage-9-drawn-star-balanced-resistive-neutral.request.json"
        ))
        .unwrap();
        let mut drawing = request["schematic"].clone();
        drawing["components"][0]["distributedTerminals"] = serde_json::json!({
            "l1": { "x": -8, "y": 2 },
            "l2": { "x": -4, "y": 0 },
            "l3": { "x": 4, "y": -2 },
            "n": { "x": 8, "y": -4 }
        });
        let schematic: Schematic = serde_json::from_value(drawing).unwrap();
        write_project_file(&path, &schematic).unwrap();
        let session = ProjectSession::default();
        assert!(
            session
                .load_with(&path, true)
                .unwrap_err()
                .contains("distributed supply")
        );
        assert_eq!(session.current_path().unwrap(), None);
        assert_eq!(session.load(&path).unwrap(), schematic);
    }

    #[test]
    fn opening_v1_does_not_rewrite_it_and_explicit_save_writes_normalized_v4() {
        let directory = tempfile::tempdir().unwrap();
        let path = project_path(&directory, "legacy");
        let bytes = include_bytes!("../../../tests/golden/stage-8-legacy-divider.ocircuit");
        fs::write(&path, bytes).unwrap();
        let session = ProjectSession::default();
        let schematic = session.load(&path).unwrap();
        assert_eq!(schematic.schema_version, 4);
        assert!(schematic.rails.is_empty());
        assert_eq!(schematic, divider());
        assert_eq!(fs::read(&path).unwrap(), bytes);
        session.save_to(&path, &schematic).unwrap();
        let saved: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(saved["schemaVersion"], 4);
        assert_eq!(saved["rails"], serde_json::json!([]));
        assert_eq!(read_project_file(&path).unwrap(), schematic);
    }

    #[test]
    fn save_and_open_round_trip_only_the_schematic() {
        let directory = tempfile::tempdir().expect("temporary directory should be created");
        let path = project_path(&directory, "divider");
        let expected = divider();

        write_project_file(&path, &expected).expect("the schematic should save");

        let serialized = fs::read_to_string(&path).expect("the project should be readable");
        assert!(serialized.ends_with('\n'));
        assert!(!serialized.contains("snapshot"));
        assert!(!serialized.contains("diagnostics"));
        assert!(!serialized.contains("runtimeState"));
        assert_eq!(
            read_project_file(&path).expect("the project should open"),
            expected
        );
    }

    #[test]
    fn save_adds_the_native_extension_when_the_dialog_omits_it() {
        let directory = tempfile::tempdir().expect("temporary directory should be created");
        let path = directory.path().join("new-project");

        let saved = write_project_file(&path, &divider()).expect("the schematic should save");

        assert_eq!(saved, project_path(&directory, "new-project"));
        assert!(saved.is_file());
    }

    #[test]
    fn rejects_malformed_unknown_and_unsupported_project_data() {
        let directory = tempfile::tempdir().expect("temporary directory should be created");
        let path = project_path(&directory, "invalid");

        for contents in [
            "{not json",
            r#"{"schemaVersion":4,"components":[],"wires":[],"junctions":[],"referenceMarkers":[]}"#,
            r#"{"schemaVersion":1,"components":[],"wires":[],"junctions":[],"referenceMarkers":[],"runtimeState":{}}"#,
        ] {
            fs::write(&path, contents).expect("invalid fixture should be written");
            assert!(read_project_file(&path).is_err());
        }
    }

    #[test]
    fn rejects_invalid_ids_rotations_and_catalog_parameter_values() {
        let directory = tempfile::tempdir().expect("temporary directory should be created");
        let path = project_path(&directory, "invalid-structure");
        let original: serde_json::Value =
            serde_json::from_str(DIVIDER).expect("the canonical JSON should parse");

        let mut invalid_id = original.clone();
        invalid_id["components"][0]["id"] = serde_json::json!("not-a-uuid");

        let mut duplicate_id = original.clone();
        duplicate_id["components"][1]["id"] = duplicate_id["components"][0]["id"].clone();

        let mut invalid_rotation = original.clone();
        invalid_rotation["components"][0]["rotationDeg"] = serde_json::json!(45);

        let mut invalid_parameter = original;
        invalid_parameter["components"][1]["parameters"]["resistanceOhms"] = serde_json::json!(0);

        for invalid in [
            invalid_id,
            duplicate_id,
            invalid_rotation,
            invalid_parameter,
        ] {
            fs::write(
                &path,
                serde_json::to_vec(&invalid).expect("the invalid document should serialize"),
            )
            .expect("invalid fixture should be written");
            assert!(read_project_file(&path).is_err());
        }
    }

    #[test]
    fn invalid_open_does_not_replace_the_active_project_path() {
        let directory = tempfile::tempdir().expect("temporary directory should be created");
        let existing = project_path(&directory, "existing");
        let invalid = project_path(&directory, "invalid");
        write_project_file(&existing, &divider()).expect("existing project should be written");
        fs::write(&invalid, "{}").expect("invalid project should be written");

        let session = ProjectSession::default();
        session
            .load(&existing)
            .expect("the existing project should load");
        assert!(session.load(&invalid).is_err());

        assert_eq!(session.current_path().unwrap(), Some(existing));
    }

    #[test]
    fn a_rail_project_is_refused_for_an_assignment_and_keeps_the_active_path() {
        let directory = tempfile::tempdir().expect("temporary directory should be created");
        let existing = project_path(&directory, "existing");
        let railed = project_path(&directory, "railed");
        write_project_file(&existing, &divider()).expect("existing project should be written");
        fs::write(
            &railed,
            r#"{"schemaVersion":2,"components":[],"wires":[],"junctions":[],"referenceMarkers":[],
"rails":[{"id":"00000000-0000-4000-8000-000000000080","name":"L+","start":{"x":0,"y":0},"end":{"x":0,"y":20}}]}"#,
        )
        .expect("rail project should be written");
        let before = fs::read(&railed).expect("the file can be read");

        let session = ProjectSession::default();
        session
            .load(&existing)
            .expect("the existing project should load");

        // Refused after reading, before the path moves, and the file is untouched.
        assert_eq!(
            session.load_with(&railed, true).unwrap_err(),
            RAILS_IN_ASSIGNMENT
        );
        assert_eq!(session.current_path().unwrap(), Some(existing.clone()));
        assert_eq!(fs::read(&railed).unwrap(), before);

        // A rail-free project still opens for an assignment, and a rail project opens as before.
        assert!(session.load_with(&existing, true).is_ok());
        let opened = session
            .load(&railed)
            .expect("a rail project opens normally");
        assert_eq!(opened.rails.len(), 1);
        assert_eq!(session.current_path().unwrap(), Some(railed));
    }

    const R1: &str = "00000000-0000-4000-8000-000000000002";
    const WIRE: &str = "00000000-0000-4000-8000-000000000004";

    fn documented(documentation: serde_json::Value) -> Schematic {
        let mut value = serde_json::to_value(divider()).unwrap();
        for (key, entry) in documentation.as_object().unwrap() {
            value["documentation"][key] = entry.clone();
        }
        serde_json::from_value(value).expect("the documented schematic should deserialize")
    }

    fn designators() -> serde_json::Value {
        serde_json::json!({"designators": [{"componentId": R1, "designator": "R1"}]})
    }

    #[test]
    fn documentation_round_trips_through_the_project_file_and_nothing_derived_is_stored() {
        let directory = tempfile::tempdir().expect("temporary directory should be created");
        let path = project_path(&directory, "documented");
        let schematic = documented(serde_json::json!({
            "designators": [{"componentId": R1, "designator": "R1"}],
            "wireNumbers": [{"wireId": WIRE, "number": "12"}],
            "terminals": [{"id": "00000000-0000-4000-8000-000000001200", "strip": "X1",
                "label": "1", "position": {"x": 3, "y": 4}}],
            "notes": [{"id": "00000000-0000-4000-8000-000000001201",
                "position": {"x": 0, "y": 0}, "text": "Main supply"}],
            "titleBlock": {"title": "Divider", "drawingNumber": "D-1", "revision": "A",
                "author": "Student", "company": "", "date": "2026-11-20"},
            "sheets": [{"id": "00000000-0000-4000-8000-000000001202", "name": "Power",
                "size": "a4", "origin": {"x": 0, "y": 0}}],
        }));

        write_project_file(&path, &schematic).expect("a documented project should save");
        assert_eq!(read_project_file(&path).unwrap(), schematic);

        let saved: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        let mut keys: Vec<_> = saved.as_object().unwrap().keys().cloned().collect();
        keys.sort();
        assert_eq!(
            keys,
            [
                "components",
                "documentation",
                "junctions",
                "rails",
                "referenceMarkers",
                "schemaVersion",
                "wires",
            ]
        );
        let mut documentation_keys: Vec<_> = saved["documentation"]
            .as_object()
            .unwrap()
            .keys()
            .cloned()
            .collect();
        documentation_keys.sort();
        assert_eq!(
            documentation_keys,
            [
                "designators",
                "notes",
                "sheets",
                "terminals",
                "titleBlock",
                "wireNumbers"
            ]
        );
    }

    #[test]
    fn an_invalid_documentation_save_leaves_the_file_and_the_path_unchanged() {
        let directory = tempfile::tempdir().expect("temporary directory should be created");
        let path = project_path(&directory, "kept");
        let other = project_path(&directory, "other");
        write_project_file(&path, &documented(designators())).unwrap();
        let before = fs::read(&path).unwrap();

        let mut invalid = documented(designators());
        invalid.documentation.designators[0].designator = "I1".to_owned();
        let session = ProjectSession::default();
        session.load(&path).expect("the project should load");

        assert!(session.save_to(&path, &invalid).is_err());
        assert!(session.save_to(&other, &invalid).is_err());
        assert_eq!(fs::read(&path).unwrap(), before);
        assert!(!other.exists());
        assert_eq!(session.current_path().unwrap(), Some(path));
    }

    #[test]
    fn an_assignment_drops_designators_and_refuses_other_documentation_before_the_path_moves() {
        let directory = tempfile::tempdir().expect("temporary directory should be created");
        let existing = project_path(&directory, "existing");
        let named = project_path(&directory, "named");
        write_project_file(&existing, &divider()).unwrap();
        write_project_file(&named, &documented(designators())).unwrap();

        let session = ProjectSession::default();
        session.load(&existing).unwrap();

        // Designators alone open, dropped; the file itself is not rewritten.
        let before = fs::read(&named).unwrap();
        let opened = session
            .load_with(&named, true)
            .expect("designators are dropped");
        assert!(opened.documentation.is_empty());
        assert_eq!(opened.components, divider().components);
        assert_eq!(fs::read(&named).unwrap(), before);
        assert_eq!(session.current_path().unwrap(), Some(named.clone()));

        // Every other kind of documentation is refused, and the path stays where it was.
        session.set_path(existing.clone()).unwrap();
        let others = [
            serde_json::json!({"wireNumbers": [{"wireId": WIRE, "number": "1"}]}),
            serde_json::json!({"terminals": [{"id": "00000000-0000-4000-8000-000000001200",
                "strip": "X1", "label": "1", "position": {"x": 0, "y": 0}}]}),
            serde_json::json!({"notes": [{"id": "00000000-0000-4000-8000-000000001201",
                "position": {"x": 0, "y": 0}, "text": "x"}]}),
            serde_json::json!({"sheets": [{"id": "00000000-0000-4000-8000-000000001202",
                "name": "A", "size": "a4", "origin": {"x": 0, "y": 0}}]}),
            serde_json::json!({"titleBlock": {"title": "T", "drawingNumber": "",
                "revision": "", "author": "", "company": "", "date": ""}}),
            // Designators together with anything else are still refused whole.
            serde_json::json!({"designators": [{"componentId": R1, "designator": "R1"}],
                "wireNumbers": [{"wireId": WIRE, "number": "1"}]}),
        ];
        for documentation in others {
            let path = project_path(&directory, "documented");
            write_project_file(&path, &documented(documentation.clone())).unwrap();
            assert_eq!(
                session.load_with(&path, true).unwrap_err(),
                DOCUMENTATION_IN_ASSIGNMENT,
                "{documentation}"
            );
            assert_eq!(session.current_path().unwrap(), Some(existing.clone()));
            // Outside assignment mode the same file opens with its documentation intact.
            assert!(!session.load(&path).unwrap().documentation.is_empty());
            session.set_path(existing.clone()).unwrap();
        }
    }

    #[test]
    fn failed_save_leaves_the_previous_project_file_unchanged() {
        let directory = tempfile::tempdir().expect("temporary directory should be created");
        let path = project_path(&directory, "existing");
        let original = divider();
        write_project_file(&path, &original).expect("the original project should be written");
        let before = fs::read(&path).expect("the original bytes should be readable");

        let mut invalid = original;
        invalid.schema_version = open_circuit_engine::SCHEMA_VERSION + 1;
        let session = ProjectSession::default();
        session
            .load(&path)
            .expect("the original project should load");
        assert!(session.save_to(&path, &invalid).is_err());

        assert_eq!(
            fs::read(&path).expect("the original bytes should remain"),
            before
        );
        assert_eq!(session.current_path().unwrap(), Some(path));
    }

    #[test]
    fn rejects_non_native_extensions() {
        let directory = tempfile::tempdir().expect("temporary directory should be created");
        let path = directory.path().join("project.json");

        assert!(write_project_file(&path, &divider()).is_err());
        assert!(read_project_file(&path).is_err());
    }

    const STAGE_3_SCHEMATICS: [(&str, &str); 6] = [
        (
            "rc-charge",
            include_str!("../../../tests/golden/stage-3-rc-charge.schematic.json"),
        ),
        (
            "rc-discharge",
            include_str!("../../../tests/golden/stage-3-rc-discharge.schematic.json"),
        ),
        (
            "rl-rise",
            include_str!("../../../tests/golden/stage-3-rl-rise.schematic.json"),
        ),
        (
            "rl-decay",
            include_str!("../../../tests/golden/stage-3-rl-decay.schematic.json"),
        ),
        (
            "lossless-lc",
            include_str!("../../../tests/golden/stage-3-lossless-lc.schematic.json"),
        ),
        (
            "dc-inductor",
            include_str!("../../../tests/golden/stage-3-dc-inductor.schematic.json"),
        ),
    ];

    #[test]
    fn capacitor_and_inductor_schematics_round_trip_with_their_initial_conditions() {
        let directory = tempfile::tempdir().expect("temporary directory should be created");

        for (name, contents) in STAGE_3_SCHEMATICS {
            let path = project_path(&directory, name);
            let expected: Schematic =
                serde_json::from_str(contents).expect("the Stage 3 fixture should deserialize");

            write_project_file(&path, &expected).expect("the schematic should save");

            let serialized = fs::read_to_string(&path).expect("the project should be readable");
            for computed in ["snapshot", "layout", "runId", "trace", "history", "values"] {
                assert!(!serialized.contains(computed), "{name} stores {computed}");
            }
            assert_eq!(
                read_project_file(&path).expect("the project should open"),
                expected,
                "{name} does not round-trip"
            );
        }
    }

    #[test]
    fn an_explicit_zero_initial_condition_is_kept_and_an_unset_one_stays_absent() {
        let directory = tempfile::tempdir().expect("temporary directory should be created");
        let stage_3 = |name: &str| {
            STAGE_3_SCHEMATICS
                .iter()
                .find(|(candidate, _)| *candidate == name)
                .map(|(_, contents)| *contents)
                .expect("a Stage 3 fixture")
        };

        // The RC charge capacitor starts at an explicit 0 V and the RL rise inductor at an
        // explicit 0 A: zero is a value, not "not set".
        for (name, key) in [
            ("rc-charge", "initialVoltageVolts"),
            ("rl-rise", "initialCurrentAmps"),
        ] {
            let path = project_path(&directory, name);
            let schematic: Schematic = serde_json::from_str(stage_3(name)).unwrap();
            write_project_file(&path, &schematic).unwrap();
            let saved: serde_json::Value =
                serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
            let parameters = saved["components"]
                .as_array()
                .unwrap()
                .iter()
                .find_map(|component| component["parameters"].get(key))
                .unwrap_or_else(|| panic!("{name} lost its explicit {key}"));

            assert_eq!(parameters, &serde_json::json!(0.0));
            assert_eq!(read_project_file(&path).unwrap(), schematic);
        }

        // The DC inductor has no initial current: the saved file has no such key, and not
        // a null either.
        let path = project_path(&directory, "dc-inductor");
        let schematic: Schematic = serde_json::from_str(stage_3("dc-inductor")).unwrap();
        write_project_file(&path, &schematic).unwrap();
        let serialized = fs::read_to_string(&path).unwrap();

        assert!(!serialized.contains("initialCurrentAmps"));
        assert!(!serialized.contains("null"));
    }

    #[test]
    fn rejects_invalid_capacitor_and_inductor_parameters_on_open() {
        let directory = tempfile::tempdir().expect("temporary directory should be created");
        let path = project_path(&directory, "invalid-dynamics");
        let rc: serde_json::Value = serde_json::from_str(STAGE_3_SCHEMATICS[0].1).unwrap();
        let capacitor = |edit: &dyn Fn(&mut serde_json::Value)| {
            let mut document = rc.clone();
            let component = document["components"]
                .as_array_mut()
                .unwrap()
                .iter_mut()
                .find(|component| component["typeId"] == "capacitor")
                .unwrap();
            edit(&mut component["parameters"]);
            document
        };

        for invalid in [
            // A null initial condition is invalid; unset means absent.
            capacitor(&|parameters| parameters["initialVoltageVolts"] = serde_json::Value::Null),
            capacitor(&|parameters| parameters["capacitanceFarads"] = serde_json::json!(0)),
            capacitor(&|parameters| parameters["capacitanceFarads"] = serde_json::json!(-1e-5)),
            capacitor(&|parameters| parameters["initialVoltageVolts"] = serde_json::json!("0")),
            // An inductor's key on a capacitor is unknown.
            capacitor(&|parameters| parameters["initialCurrentAmps"] = serde_json::json!(0)),
        ] {
            fs::write(&path, serde_json::to_vec(&invalid).unwrap()).unwrap();

            assert!(
                read_project_file(&path).is_err(),
                "an invalid capacitor was opened: {invalid}"
            );
        }
    }
}

#[cfg(test)]
mod time_relay_coil_tests {
    use super::*;

    #[test]
    fn an_open_assignment_refuses_a_project_with_a_time_relay_coil() {
        let request: open_circuit_engine::CompileRequest = serde_json::from_str(include_str!(
            "../../../tests/golden/stage-20/pulse-control.request.json"
        ))
        .unwrap();
        let mut schematic = request.schematic;
        schematic
            .components
            .retain(|part| matches!(part, ComponentSpec::TimeRelayCoil { .. }));
        assert_eq!(schematic.components.len(), 1);

        assert!(prepare_open_project(schematic.clone(), false).is_ok());
        assert!(prepare_open_project(schematic, true).is_err());
    }
}
