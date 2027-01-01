//! Frame envelope checks. The golden fixture was produced by an independent encoder
//! written from the specification (docs/contracts/stage-1.md section 8); the TypeScript
//! decoder test (`src/store/frameCodec.test.ts`) reads the same file.

use open_circuit_app_lib::frame::{
    FIXED_HEADER_LEN, FrameError, MAX_REVISION_BYTES, MAX_STATE_COUNT, MAX_VALUE_COUNT,
    decode_frame, encode_frame, payload_offset,
};
use open_circuit_engine::{
    DeviceState, EmergencyStopPosition, FrameMetadata, KeySwitchPosition, PushButtonPosition,
    RelayContactState, ResultSnapshot, SelectorPosition, StableId, SwitchPosition,
};
use serde::Deserialize;

const FIXTURE: &str = include_str!("../../../tests/golden/stage-1-frame.json");
const STATE_FIXTURE: &str = include_str!("../../../tests/golden/stage-4-frame.json");
const STAGE_6_FIXTURE: &str = include_str!("../../../tests/golden/stage-6-frame.json");
const RUN_ID: &str = "00000000-0000-4000-8000-0000000000a0";

#[derive(Deserialize)]
struct Fixture {
    snapshot: ResultSnapshot,
    hex: String,
}

fn fixture() -> Fixture {
    serde_json::from_str(FIXTURE).expect("the golden frame fixture must parse")
}

fn from_hex(hex: &str) -> Vec<u8> {
    (0..hex.len())
        .step_by(2)
        .map(|index| u8::from_str_radix(&hex[index..index + 2], 16).expect("valid hex"))
        .collect()
}

fn snapshot(revision: &str, values: Vec<f64>) -> ResultSnapshot {
    ResultSnapshot {
        metadata: FrameMetadata {
            run_id: StableId::parse(RUN_ID).expect("valid run ID"),
            document_revision: revision.to_owned(),
            layout_version: 1,
            simulation_step: 7,
            simulation_time_seconds: 0.007,
            frame_sequence: 2,
        },
        values,
        states: Vec::new(),
    }
}

#[test]
fn encoder_produces_exactly_the_golden_bytes() {
    let fixture = fixture();

    assert_eq!(
        encode_frame(&fixture.snapshot).expect("the fixture snapshot encodes"),
        from_hex(&fixture.hex)
    );
}

#[test]
fn decoder_reads_the_golden_bytes() {
    let fixture = fixture();

    assert_eq!(
        decode_frame(&from_hex(&fixture.hex)).expect("the golden frame decodes"),
        fixture.snapshot
    );
}

#[test]
fn payload_starts_aligned_for_every_revision_length() {
    for revision_len in 0..=40 {
        let start = payload_offset(revision_len);

        assert_eq!(start % 8, 0, "revision length {revision_len}");
        assert!(start >= FIXED_HEADER_LEN + revision_len);
        assert!(start < FIXED_HEADER_LEN + revision_len + 8);

        let revision = "r".repeat(revision_len);
        let frame = encode_frame(&snapshot(&revision, vec![1.5, -2.5])).expect("encodes");
        assert_eq!(frame.len(), start + 16, "revision length {revision_len}");
    }
}

#[test]
fn round_trips_awkward_values_and_unicode_revisions() {
    let original = snapshot(
        "\u{feff}révision-ö-✓",
        vec![0.0, -0.0, f64::MIN_POSITIVE, f64::MAX, -1e-300, 1.0 / 3.0],
    );
    let decoded = decode_frame(&encode_frame(&original).expect("encodes")).expect("decodes");

    assert_eq!(decoded.metadata, original.metadata);
    for (decoded, original) in decoded.values.iter().zip(&original.values) {
        assert_eq!(decoded.to_bits(), original.to_bits());
    }
}

#[test]
fn round_trips_an_empty_payload() {
    let original = snapshot("rev", Vec::new());

    assert_eq!(
        decode_frame(&encode_frame(&original).expect("encodes")).expect("decodes"),
        original
    );
}

#[test]
fn encoder_refuses_non_finite_data_and_oversized_input() {
    for bad in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
        assert_eq!(
            encode_frame(&snapshot("rev", vec![1.0, bad])),
            Err(FrameError::NonFiniteValue)
        );
    }

    let mut with_bad_time = snapshot("rev", vec![1.0]);
    with_bad_time.metadata.simulation_time_seconds = f64::NAN;
    assert_eq!(encode_frame(&with_bad_time), Err(FrameError::NonFiniteTime));

    assert_eq!(
        encode_frame(&snapshot(&"x".repeat(MAX_REVISION_BYTES + 1), vec![1.0])),
        Err(FrameError::RevisionTooLong {
            length: MAX_REVISION_BYTES + 1
        })
    );
    assert_eq!(
        encode_frame(&snapshot("rev", vec![0.0; MAX_VALUE_COUNT + 1])),
        Err(FrameError::TooManyValues {
            count: MAX_VALUE_COUNT + 1
        })
    );
    assert!(encode_frame(&snapshot(&"x".repeat(MAX_REVISION_BYTES), vec![1.0])).is_ok());
}

fn golden() -> Vec<u8> {
    from_hex(&fixture().hex)
}

#[test]
fn decoder_rejects_corrupted_frames() {
    let good = golden();

    assert_eq!(
        decode_frame(&good[..FIXED_HEADER_LEN - 1]),
        Err(FrameError::Truncated {
            length: FIXED_HEADER_LEN - 1
        })
    );
    assert_eq!(decode_frame(&[]), Err(FrameError::Truncated { length: 0 }));

    let mut bad_magic = good.clone();
    bad_magic[0] = b'X';
    assert_eq!(decode_frame(&bad_magic), Err(FrameError::BadMagic));

    let mut short = good.clone();
    short.truncate(good.len() - 1);
    assert!(matches!(
        decode_frame(&short),
        Err(FrameError::LengthMismatch { .. })
    ));

    let mut long = good.clone();
    long.push(0);
    assert!(matches!(
        decode_frame(&long),
        Err(FrameError::LengthMismatch { .. })
    ));

    let mut bad_padding = good.clone();
    bad_padding[60 + 11] = 1;
    assert_eq!(decode_frame(&bad_padding), Err(FrameError::NonZeroPadding));

    let mut bad_utf8 = good.clone();
    bad_utf8[60] = 0xff;
    assert_eq!(decode_frame(&bad_utf8), Err(FrameError::InvalidRevision));
}

#[test]
fn decoder_rejects_non_finite_payload_and_time() {
    let good = golden();
    let payload_start = payload_offset(11);

    for bits in [f64::NAN.to_bits(), f64::INFINITY.to_bits()] {
        let mut frame = good.clone();
        frame[payload_start..payload_start + 8].copy_from_slice(&bits.to_le_bytes());
        assert_eq!(decode_frame(&frame), Err(FrameError::NonFiniteValue));
    }

    let mut frame = good;
    frame[24..32].copy_from_slice(&f64::NAN.to_bits().to_le_bytes());
    assert_eq!(decode_frame(&frame), Err(FrameError::NonFiniteTime));
}

#[test]
fn decoder_rejects_headers_that_overstate_their_size() {
    let good = golden();

    // A huge value count must be refused before any arithmetic on it is trusted.
    let mut huge_count = good.clone();
    huge_count[48..52].copy_from_slice(&u32::MAX.to_le_bytes());
    assert_eq!(
        decode_frame(&huge_count),
        Err(FrameError::TooManyValues {
            count: u32::MAX as usize
        })
    );

    let mut huge_state_count = good.clone();
    huge_state_count[52..56].copy_from_slice(&u32::MAX.to_le_bytes());
    assert_eq!(
        decode_frame(&huge_state_count),
        Err(FrameError::TooManyStates {
            count: u32::MAX as usize
        })
    );

    let mut huge_revision = good;
    huge_revision[56..60].copy_from_slice(&u32::MAX.to_le_bytes());
    assert_eq!(
        decode_frame(&huge_revision),
        Err(FrameError::RevisionTooLong {
            length: u32::MAX as usize
        })
    );
}

/// Reads a golden file with a `frame` object and the independently encoded `hex` of it.
fn golden_state_frame(fixture: &str) -> (ResultSnapshot, Vec<u8>) {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct FrameData {
        layout_version: u32,
        frame_sequence: u64,
        simulation_step: u64,
        simulation_time_seconds: f64,
        run_id: String,
        document_revision: String,
        values: Vec<f64>,
        states: Vec<DeviceState>,
    }
    #[derive(Deserialize)]
    struct StateFixture {
        frame: FrameData,
        hex: String,
    }
    let fixture: StateFixture = serde_json::from_str(fixture).unwrap();
    let frame = ResultSnapshot {
        metadata: FrameMetadata {
            run_id: StableId::parse(fixture.frame.run_id).unwrap(),
            document_revision: fixture.frame.document_revision,
            layout_version: fixture.frame.layout_version,
            simulation_step: fixture.frame.simulation_step,
            simulation_time_seconds: fixture.frame.simulation_time_seconds,
            frame_sequence: fixture.frame.frame_sequence,
        },
        values: fixture.frame.values,
        states: fixture.frame.states,
    };
    (frame, from_hex(&fixture.hex))
}

#[test]
fn stage4_state_frame_matches_the_independent_golden() {
    let (frame, expected) = golden_state_frame(STATE_FIXTURE);
    assert_eq!(encode_frame(&frame).unwrap(), expected);
    assert_eq!(decode_frame(&expected).unwrap(), frame);
    assert!(matches!(
        frame.states.as_slice(),
        [DeviceState::Relay {
            state: RelayContactState::Picked,
            ..
        }]
    ));
}

#[test]
fn stage6_state_frame_matches_the_independent_golden() {
    let (frame, expected) = golden_state_frame(STAGE_6_FIXTURE);
    assert_eq!(encode_frame(&frame).unwrap(), expected);
    assert_eq!(decode_frame(&expected).unwrap(), frame);
    assert!(matches!(
        frame.states.as_slice(),
        [
            DeviceState::Switch {
                position: SwitchPosition::Closed,
                conducting: true,
                ..
            },
            DeviceState::PushButton {
                position: PushButtonPosition::Released,
                conducting: true,
                ..
            },
            DeviceState::Contactor {
                state: RelayContactState::Picked,
                ..
            },
        ]
    ));
}

#[test]
fn state_encoder_rejects_unsorted_and_future_transitions() {
    let mut frame = snapshot("rev", vec![]);
    frame.states = vec![
        DeviceState::Relay {
            component_id: StableId::parse("00000000-0000-4000-8000-000000000002").unwrap(),
            state: RelayContactState::Released,
            last_transition_time_seconds: None,
        },
        DeviceState::Relay {
            component_id: StableId::parse("00000000-0000-4000-8000-000000000001").unwrap(),
            state: RelayContactState::Released,
            last_transition_time_seconds: None,
        },
    ];
    assert_eq!(encode_frame(&frame), Err(FrameError::UnsortedStates));
    frame.states.reverse();
    if let DeviceState::Relay {
        last_transition_time_seconds,
        ..
    } = &mut frame.states[0]
    {
        *last_transition_time_seconds = Some(0.008);
    }
    assert_eq!(encode_frame(&frame), Err(FrameError::InvalidTransitionTime));
    assert!(frame.states.len() <= MAX_STATE_COUNT);
}

#[test]
fn decoder_renders_any_16_byte_run_id_in_canonical_form() {
    // Raw bytes carry no letter case. Whatever the 16 bytes are, the decoded ID is the
    // lowercase hyphenated form, which is what a StableId requires.
    let mut frame = golden();
    frame[32..48].fill(0xff);
    let decoded = decode_frame(&frame).expect("a 16-byte UUID always decodes");

    assert_eq!(
        decoded.metadata.run_id.as_str(),
        "ffffffff-ffff-ffff-ffff-ffffffffffff"
    );
}

#[test]
fn switch_and_push_button_records_carry_the_conducting_flag() {
    let switch_id = StableId::parse("00000000-0000-4000-8000-000000000001").unwrap();
    let button_id = StableId::parse("00000000-0000-4000-8000-000000000002").unwrap();
    let mut frame = snapshot("rev", vec![1.5]);
    frame.states = vec![
        DeviceState::Switch {
            component_id: switch_id,
            position: SwitchPosition::Closed,
            conducting: true,
            last_transition_time_seconds: Some(0.004),
        },
        DeviceState::PushButton {
            component_id: button_id,
            position: PushButtonPosition::Released,
            conducting: true,
            last_transition_time_seconds: None,
        },
    ];
    let bytes = encode_frame(&frame).unwrap();
    assert_eq!(decode_frame(&bytes).unwrap(), frame);

    // Stage 6 contract section 5.2: kind 3 switch, kind 4 push button; flags bit 0 is a
    // transition time and bit 1 is `conducting`.
    let records = payload_offset("rev".len()) + 8;
    let record = |index: usize| &bytes[records + 32 * index..records + 32 * (index + 1)];
    assert_eq!(&record(0)[16..20], &[3, 1, 3, 0]);
    assert_eq!(&record(0)[24..32], &0.004_f64.to_le_bytes());
    assert_eq!(&record(1)[16..20], &[4, 0, 2, 0]);
    assert_eq!(&record(1)[24..32], &[0; 8]);
}

#[test]
fn the_conducting_flag_is_defined_only_for_switches_and_push_buttons() {
    let mut frame = snapshot("rev", vec![]);
    frame.states = vec![DeviceState::Relay {
        component_id: StableId::parse("00000000-0000-4000-8000-000000000001").unwrap(),
        state: RelayContactState::Released,
        last_transition_time_seconds: None,
    }];
    let bytes = encode_frame(&frame).unwrap();
    let flags = payload_offset("rev".len()) + 18;
    let mut with_conducting = bytes.clone();
    with_conducting[flags] = 2;
    assert_eq!(
        decode_frame(&with_conducting),
        Err(FrameError::InvalidState)
    );
    // Bits above the two defined ones stay rejected, and so does a kind that is not defined.
    let mut unknown_bit = bytes.clone();
    unknown_bit[flags] = 4;
    assert_eq!(decode_frame(&unknown_bit), Err(FrameError::InvalidState));
    let mut unknown_kind = bytes;
    unknown_kind[flags - 2] = 29;
    assert_eq!(decode_frame(&unknown_kind), Err(FrameError::InvalidState));
}

#[test]
fn time_relays_round_trip_and_reject_reserved_state_bits() {
    let mut frame = snapshot("rev", vec![]);
    frame.states = vec![
        DeviceState::RelayOnDelay {
            component_id: StableId::parse("00000000-0000-4000-8000-000000000001").unwrap(),
            energized: true,
            output_on: false,
            timing: true,
            last_transition_time_seconds: None,
        },
        DeviceState::RelayOffDelay {
            component_id: StableId::parse("00000000-0000-4000-8000-000000000002").unwrap(),
            energized: false,
            output_on: true,
            timing: true,
            last_transition_time_seconds: Some(0.004),
        },
        DeviceState::RelayPulseOn {
            component_id: StableId::parse("00000000-0000-4000-8000-000000000003").unwrap(),
            energized: true,
            output_on: true,
            timing: true,
            last_transition_time_seconds: None,
        },
        DeviceState::RelayPulseOff {
            component_id: StableId::parse("00000000-0000-4000-8000-000000000004").unwrap(),
            energized: false,
            output_on: true,
            timing: true,
            last_transition_time_seconds: None,
        },
        DeviceState::RelayOnOffDelay {
            component_id: StableId::parse("00000000-0000-4000-8000-000000000005").unwrap(),
            energized: true,
            output_on: false,
            timing: true,
            last_transition_time_seconds: None,
        },
        DeviceState::RelayFlasher {
            component_id: StableId::parse("00000000-0000-4000-8000-000000000006").unwrap(),
            energized: true,
            output_on: true,
            timing: false,
            last_transition_time_seconds: None,
        },
        DeviceState::RelayStarDelta {
            component_id: StableId::parse("00000000-0000-4000-8000-000000000007").unwrap(),
            energized: true,
            star_on: false,
            timing: false,
            delta_on: true,
            last_transition_time_seconds: None,
        },
        DeviceState::RelayControlOffDelay {
            component_id: StableId::parse("00000000-0000-4000-8000-000000000008").unwrap(),
            energized: true,
            output_on: true,
            timing: true,
            control_on: false,
            last_transition_time_seconds: None,
        },
        DeviceState::RelayControlPulse {
            component_id: StableId::parse("00000000-0000-4000-8000-000000000009").unwrap(),
            energized: true,
            output_on: false,
            timing: true,
            control_on: true,
            last_transition_time_seconds: None,
        },
    ];
    let bytes = encode_frame(&frame).unwrap();
    assert_eq!(decode_frame(&bytes).unwrap(), frame);
    let offset = payload_offset("rev".len());
    assert_eq!(&bytes[offset + 16..offset + 20], &[6, 5, 0, 0]);
    assert_eq!(&bytes[offset + 48..offset + 52], &[7, 6, 1, 0]);
    assert_eq!(&bytes[offset + 80..offset + 82], &[22, 7]);
    assert_eq!(&bytes[offset + 112..offset + 114], &[23, 6]);
    assert_eq!(&bytes[offset + 144..offset + 146], &[24, 5]);
    assert_eq!(&bytes[offset + 176..offset + 178], &[25, 3]);
    assert_eq!(&bytes[offset + 208..offset + 210], &[26, 9]);
    assert_eq!(&bytes[offset + 240..offset + 242], &[27, 7]);
    assert_eq!(&bytes[offset + 272..offset + 274], &[28, 13]);
    let mut both_closed = bytes.clone();
    both_closed[offset + 209] |= 2;
    assert_eq!(decode_frame(&both_closed), Err(FrameError::InvalidState));
    // Kinds 6, 7 and 22 to 25 define three bits and the others four.
    for (record, reserved) in [8, 8, 8, 8, 8, 8, 16, 16, 16].into_iter().enumerate() {
        let mut invalid = bytes.clone();
        invalid[offset + 17 + 32 * record] |= reserved;
        assert_eq!(
            decode_frame(&invalid),
            Err(FrameError::InvalidState),
            "record {record}"
        );
    }
}

#[test]
fn operator_contacts_use_the_stage_14_state_record_table() {
    let id = |number| StableId::parse(format!("00000000-0000-4000-8000-{number:012}")).unwrap();
    let mut frame = snapshot("rev", vec![]);
    frame.states = vec![
        DeviceState::LimitSwitch {
            component_id: id(1),
            position: PushButtonPosition::Pressed,
            last_transition_time_seconds: None,
        },
        DeviceState::EmergencyStop {
            component_id: id(2),
            position: EmergencyStopPosition::Latched,
            last_transition_time_seconds: None,
        },
        DeviceState::SelectorSwitch {
            component_id: id(3),
            position: SelectorPosition::Right,
            last_transition_time_seconds: Some(0.004),
        },
        DeviceState::KeySwitch {
            component_id: id(4),
            position: KeySwitchPosition::Off,
            last_transition_time_seconds: None,
        },
    ];
    let bytes = encode_frame(&frame).unwrap();
    assert_eq!(decode_frame(&bytes).unwrap(), frame);
    let start = payload_offset("rev".len());
    for (index, expected) in [[8, 1, 0, 0], [9, 1, 0, 0], [10, 2, 1, 0], [11, 0, 0, 0]]
        .iter()
        .enumerate()
    {
        assert_eq!(
            &bytes[start + index * 32 + 16..start + index * 32 + 20],
            expected
        );
    }
    let mut malformed = bytes;
    malformed[start + 64 + 17] = 3;
    assert_eq!(decode_frame(&malformed), Err(FrameError::InvalidState));
}

#[test]
fn indicators_and_actuators_use_the_stage_14_state_record_table() {
    let id = |number| StableId::parse(format!("00000000-0000-4000-8000-{number:012}")).unwrap();
    let mut frame = snapshot("rev", vec![]);
    frame.states = vec![
        DeviceState::Lamp {
            component_id: id(1),
            lit: true,
        },
        DeviceState::Indicator {
            component_id: id(2),
            lit: false,
        },
        DeviceState::Solenoid {
            component_id: id(3),
            energized: true,
        },
        DeviceState::Valve {
            component_id: id(4),
            position: SwitchPosition::Open,
        },
        DeviceState::Buzzer {
            component_id: id(5),
            active: true,
        },
    ];
    let bytes = encode_frame(&frame).unwrap();
    assert_eq!(decode_frame(&bytes).unwrap(), frame);
    let start = payload_offset("rev".len());
    // Kind, value, then zero flags: these records carry no transition time.
    for (index, expected) in [
        [12, 1, 0, 0],
        [13, 0, 0, 0],
        [14, 1, 0, 0],
        [15, 1, 0, 0],
        [16, 1, 0, 0],
    ]
    .iter()
    .enumerate()
    {
        assert_eq!(
            &bytes[start + index * 32 + 16..start + index * 32 + 20],
            expected
        );
    }

    // A closed valve is 0, and a value outside the table is refused.
    frame.states[3] = DeviceState::Valve {
        component_id: id(4),
        position: SwitchPosition::Closed,
    };
    let closed = encode_frame(&frame).unwrap();
    assert_eq!(closed[start + 3 * 32 + 17], 0);
    let mut malformed = closed.clone();
    malformed[start + 17] = 2;
    assert_eq!(decode_frame(&malformed), Err(FrameError::InvalidState));
    // Flags other than zero (a transition time or a conducting bit) are refused.
    for flags in [1_u8, 2] {
        let mut flagged = closed.clone();
        flagged[start + 18] = flags;
        assert_eq!(decode_frame(&flagged), Err(FrameError::InvalidState));
    }
}

#[test]
fn a_frequency_converter_uses_state_record_kind_21_with_zero_flags() {
    let id = |number| StableId::parse(format!("00000000-0000-4000-8000-{number:012}")).unwrap();
    let mut frame = snapshot("rev", vec![]);
    frame.states = vec![
        DeviceState::FrequencyConverter {
            component_id: id(1),
            enabled: true,
        },
        DeviceState::FrequencyConverter {
            component_id: id(2),
            enabled: false,
        },
    ];
    let bytes = encode_frame(&frame).unwrap();
    assert_eq!(decode_frame(&bytes).unwrap(), frame);
    let start = payload_offset("rev".len());
    assert_eq!(&bytes[start + 16..start + 20], [21, 1, 0, 0]);
    assert_eq!(&bytes[start + 48..start + 52], [21, 0, 0, 0]);

    let mut malformed = bytes.clone();
    malformed[start + 17] = 2;
    assert_eq!(decode_frame(&malformed), Err(FrameError::InvalidState));
    let mut flagged = bytes;
    flagged[start + 18] = 2;
    assert_eq!(decode_frame(&flagged), Err(FrameError::InvalidState));
}

#[test]
fn semiconductors_use_state_record_kinds_17_to_20_with_zero_flags() {
    use open_circuit_engine::OperationalAmplifierState;
    let id = |number| StableId::parse(format!("00000000-0000-4000-8000-{number:012}")).unwrap();
    let mut frame = snapshot("rev", vec![]);
    frame.states = vec![
        DeviceState::Led {
            component_id: id(1),
            lit: true,
        },
        DeviceState::ZenerDiode {
            component_id: id(2),
            in_breakdown: true,
        },
        DeviceState::MosfetN {
            component_id: id(3),
            conducting: false,
        },
        DeviceState::OperationalAmplifier {
            component_id: id(4),
            state: OperationalAmplifierState::ClippedLow,
        },
        DeviceState::OperationalAmplifier {
            component_id: id(5),
            state: OperationalAmplifierState::ClippedHigh,
        },
    ];
    let bytes = encode_frame(&frame).unwrap();
    assert_eq!(decode_frame(&bytes).unwrap(), frame);
    let start = payload_offset("rev".len());
    for (index, expected) in [
        [17, 1, 0, 0],
        [18, 1, 0, 0],
        [19, 0, 0, 0],
        [20, 1, 0, 0],
        [20, 2, 0, 0],
    ]
    .iter()
    .enumerate()
    {
        assert_eq!(
            &bytes[start + index * 32 + 16..start + index * 32 + 20],
            expected
        );
    }

    // A value outside each table, and any flag, is refused.
    for (index, bad) in [(0, 2), (1, 2), (2, 2), (3, 3)] {
        let mut malformed = bytes.clone();
        malformed[start + index * 32 + 17] = bad;
        assert_eq!(decode_frame(&malformed), Err(FrameError::InvalidState));
    }
    let mut flagged = bytes;
    flagged[start + 18] = 1;
    assert_eq!(decode_frame(&flagged), Err(FrameError::InvalidState));
}
