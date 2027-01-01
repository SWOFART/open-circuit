//! Version-aware decoding and validation for persisted schematic documents.

use std::{error::Error, fmt};

use serde::{Deserialize, Serialize};

use crate::{
    ComponentSpec, DiagnosticCode, DiagnosticSeverity, JunctionSpec, ProjectDocumentation,
    RailSpec, ReferenceMarkerSpec, SCHEMA_VERSION, Schematic, WireSpec,
};

/// Frozen project-v2 input shape (Stage 8 to Stage 11): the current shape without
/// `documentation`. It is only ever read; saving always writes the current version.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct LegacySchematicV2 {
    schema_version: u32,
    components: Vec<ComponentSpec>,
    wires: Vec<WireSpec>,
    junctions: Vec<JunctionSpec>,
    reference_markers: Vec<ReferenceMarkerSpec>,
    rails: Vec<RailSpec>,
}

impl LegacySchematicV2 {
    fn normalize(self) -> Result<Schematic, ProjectDocumentError> {
        if self.schema_version != 2 {
            return Err(ProjectDocumentError::Invalid(vec![
                DiagnosticCode::InvalidSchemaVersion,
            ]));
        }
        reject_v4_components(&self.components)?;
        let schematic = Schematic {
            schema_version: SCHEMA_VERSION,
            components: self.components,
            wires: self.wires,
            junctions: self.junctions,
            reference_markers: self.reference_markers,
            rails: self.rails,
            documentation: ProjectDocumentation::default(),
        };
        validate_project_schematic(&schematic)?;
        Ok(schematic)
    }
}

/// Frozen assignment-v1/project-v1 input shape, never exposed as a second frontend DTO.
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct LegacySchematicV1 {
    schema_version: u32,
    components: Vec<ComponentSpec>,
    wires: Vec<WireSpec>,
    junctions: Vec<JunctionSpec>,
    reference_markers: Vec<ReferenceMarkerSpec>,
}

impl LegacySchematicV1 {
    pub(crate) fn into_current_unvalidated(self) -> Schematic {
        Schematic {
            rails: Vec::new(),
            documentation: ProjectDocumentation::default(),
            schema_version: SCHEMA_VERSION,
            components: self.components,
            wires: self.wires,
            junctions: self.junctions,
            reference_markers: self.reference_markers,
        }
    }

    pub(crate) fn normalize(self) -> Result<Schematic, ProjectDocumentError> {
        if self.schema_version != 1 {
            return Err(ProjectDocumentError::Invalid(vec![
                DiagnosticCode::InvalidSchemaVersion,
            ]));
        }
        // Project schema v1 predates Stage 9; Stage 9 devices require the current v2 format.
        if self.components.iter().any(|component| {
            matches!(
                component,
                ComponentSpec::AcVoltageSource { .. }
                    | ComponentSpec::ThreePhaseSourceStar { .. }
                    | ComponentSpec::ThreePhaseSourceDelta { .. }
                    | ComponentSpec::AcVoltmeter { .. }
                    | ComponentSpec::AcAmmeter { .. }
                    | ComponentSpec::Wattmeter { .. }
            )
        }) {
            return Err(ProjectDocumentError::Invalid(vec![
                DiagnosticCode::UnknownComponentType,
            ]));
        }
        let schematic = self.into_current_unvalidated();
        validate_project_schematic(&schematic)?;
        Ok(schematic)
    }

    pub(crate) fn from_current(schematic: &Schematic) -> Result<Self, ProjectDocumentError> {
        validate_project_schematic(schematic)?;
        reject_v4_components(&schematic.components)?;
        if !schematic.rails.is_empty() {
            return Err(ProjectDocumentError::Invalid(vec![
                DiagnosticCode::UnsupportedAssignmentRails,
            ]));
        }
        // An assignment holds no documentation (contract section 2.4); it is refused, never
        // dropped, so a student never loses data silently.
        if !schematic.documentation.is_empty() {
            return Err(ProjectDocumentError::Invalid(vec![
                DiagnosticCode::UnsupportedAssignmentDocumentation,
            ]));
        }
        Ok(Self {
            schema_version: 1,
            components: schematic.components.clone(),
            wires: schematic.wires.clone(),
            junctions: schematic.junctions.clone(),
            reference_markers: schematic.reference_markers.clone(),
        })
    }
}

/// A schematic file that is malformed or is not a valid supported document.
#[derive(Debug)]
pub enum ProjectDocumentError {
    Malformed(serde_json::Error),
    Invalid(Vec<DiagnosticCode>),
}

impl fmt::Display for ProjectDocumentError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Malformed(error) => write!(formatter, "Could not parse project JSON: {error}"),
            Self::Invalid(codes) => write!(
                formatter,
                "Project schematic failed validation: {}.",
                codes
                    .iter()
                    .map(|code| format!("{code:?}"))
                    .collect::<Vec<_>>()
                    .join(", ")
            ),
        }
    }
}

impl Error for ProjectDocumentError {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        match self {
            Self::Malformed(error) => Some(error),
            Self::Invalid(_) => None,
        }
    }
}

/// Decodes a persisted schematic and applies the current version's Engine validation.
///
/// Strict v1 through v3 input is migrated without losing fields.
/// Probe only the version, then decode the original bytes into the exact shape,
/// retaining Serde's duplicate-field detection instead of round-tripping a Value.
pub fn decode_project_json(bytes: &[u8]) -> Result<Schematic, ProjectDocumentError> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Version {
        schema_version: u32,
    }
    let version: Version =
        serde_json::from_slice(bytes).map_err(ProjectDocumentError::Malformed)?;
    if version.schema_version == 1 {
        let legacy: LegacySchematicV1 =
            serde_json::from_slice(bytes).map_err(ProjectDocumentError::Malformed)?;
        return legacy.normalize();
    }
    if version.schema_version == 2 {
        let legacy: LegacySchematicV2 =
            serde_json::from_slice(bytes).map_err(ProjectDocumentError::Malformed)?;
        return legacy.normalize();
    }
    if version.schema_version != 3 && version.schema_version != SCHEMA_VERSION {
        return Err(ProjectDocumentError::Invalid(vec![
            DiagnosticCode::InvalidSchemaVersion,
        ]));
    }
    let mut schematic: Schematic =
        serde_json::from_slice(bytes).map_err(ProjectDocumentError::Malformed)?;
    if version.schema_version == 3 {
        reject_v4_components(&schematic.components)?;
    }
    schematic.schema_version = SCHEMA_VERSION;
    validate_project_schematic(&schematic)?;
    Ok(schematic)
}

fn reject_v4_components(components: &[ComponentSpec]) -> Result<(), ProjectDocumentError> {
    if components.iter().any(|component| {
        component.distributed_terminals().is_some()
            || component.is_driven_contact()
            || matches!(
                component,
                ComponentSpec::ControlCoil { .. } | ComponentSpec::TimeRelayCoil { .. }
            )
    }) {
        return Err(ProjectDocumentError::Invalid(vec![
            DiagnosticCode::InvalidGeometry,
        ]));
    }
    Ok(())
}

/// Applies the current project format's Engine validation before persistence.
pub fn validate_project_schematic(schematic: &Schematic) -> Result<(), ProjectDocumentError> {
    let mut errors = schematic
        .validate()
        .into_iter()
        .filter(|diagnostic| diagnostic.severity == DiagnosticSeverity::Error)
        .map(|diagnostic| diagnostic.code)
        .collect::<Vec<_>>();

    let assigned = schematic
        .documentation
        .designators
        .iter()
        .map(|entry| &entry.component_id)
        .collect::<std::collections::HashSet<_>>();
    // Contacts show their driver's designator. A time relay needs one only when it drives.
    let drivers = schematic
        .components
        .iter()
        .filter_map(ComponentSpec::driver_coil_id)
        .collect::<std::collections::HashSet<_>>();
    if schematic.components.iter().any(|component| {
        (matches!(
            component,
            ComponentSpec::ControlCoil { .. } | ComponentSpec::TimeRelayCoil { .. }
        ) || drivers.contains(component.id()))
            && !assigned.contains(component.id())
    }) {
        errors.push(DiagnosticCode::InvalidDesignator);
    }

    if errors.is_empty() {
        Ok(())
    } else {
        Err(ProjectDocumentError::Invalid(errors))
    }
}

#[cfg(test)]
mod tests {
    use crate::{DiagnosticCode, Schematic};

    use super::{ProjectDocumentError, decode_project_json};

    #[test]
    fn rejects_malformed_json_and_unknown_fields() {
        assert!(matches!(
            decode_project_json(b"{not json"),
            Err(ProjectDocumentError::Malformed(_))
        ));
        assert!(matches!(
            decode_project_json(
                br#"{"schemaVersion":1,"components":[],"wires":[],"junctions":[],"referenceMarkers":[],"runtimeState":{}}"#
            ),
            Err(ProjectDocumentError::Malformed(_))
        ));
    }

    #[test]
    fn rejects_unsupported_versions_instead_of_treating_them_as_current() {
        let error = decode_project_json(
            br#"{"schemaVersion":5,"components":[],"wires":[],"junctions":[],"referenceMarkers":[]}"#,
        )
        .expect_err("unsupported schema versions must be rejected");

        assert!(matches!(
            error,
            ProjectDocumentError::Invalid(codes)
                if codes == vec![DiagnosticCode::InvalidSchemaVersion]
        ));
    }

    #[test]
    fn decodes_a_valid_version_one_document() {
        let schematic = decode_project_json(
            br#"{"schemaVersion":1,"components":[],"wires":[],"junctions":[],"referenceMarkers":[]}"#,
        )
        .expect("empty version 1 documents are valid");

        assert_eq!(
            schematic,
            Schematic {
                rails: Vec::new(),
                documentation: crate::ProjectDocumentation::default(),
                schema_version: crate::SCHEMA_VERSION,
                components: vec![],
                wires: vec![],
                junctions: vec![],
                reference_markers: vec![],
            }
        );
    }
}
