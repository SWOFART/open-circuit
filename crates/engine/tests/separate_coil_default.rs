//! The separate coil's defaults (issues #408 and #411): a coil of 100 ohm and 10 mH has a natural
//! rate of 10 000 1/s, which makes the Engine split each 1 ms step into the maximum of 64
//! substeps (a starter then runs 20 to 27 times slower than real time). The default must stay
//! slow enough that the step needs only a few substeps.

use open_circuit_engine::{ComponentTypeId, ParameterId, component_catalog};

fn default_of(type_id: ComponentTypeId, parameter: ParameterId) -> f64 {
    component_catalog()
        .component_types
        .iter()
        .find(|entry| entry.type_id == type_id)
        .and_then(|entry| entry.parameters.iter().find(|item| item.id == parameter))
        .unwrap_or_else(|| panic!("{type_id:?} has no {parameter:?}"))
        .default_value
}

#[test]
fn the_default_separate_coil_does_not_force_many_substeps() {
    let resistance = default_of(
        ComponentTypeId::ControlCoil,
        ParameterId::CoilResistanceOhms,
    );
    let inductance = default_of(
        ComponentTypeId::ControlCoil,
        ParameterId::CoilInductanceHenries,
    );
    assert_eq!(inductance, 0.5);
    // The step is 1 ms: a rate times the step under 1 needs at most 8 substeps (the limit of the
    // accuracy rule is about 0.17 per substep), far from the 64 of the old 10 mH default.
    let rate_times_step = resistance / inductance * 0.001;
    assert!(rate_times_step < 1.0, "{rate_times_step}");
}

#[test]
fn the_combined_contactor_keeps_its_own_default() {
    assert_eq!(
        default_of(
            ComponentTypeId::Contactor,
            ParameterId::CoilInductanceHenries
        ),
        0.01
    );
}
