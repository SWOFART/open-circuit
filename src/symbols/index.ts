import { timeRelayCoilSymbol } from "./timeRelayCoil";
import type { ComponentTypeId } from "../generated/ComponentTypeId";
import {
  acAmmeterSymbol,
  acVoltmeterSymbol,
  acVoltageSourceSymbol,
  threePhaseDeltaSymbol,
  threePhaseStarSymbol,
  wattmeterSymbol,
} from "./ac";
import { ammeterSymbol } from "./ammeter";
import { capacitorSymbol } from "./capacitor";
import { bjtNpnSymbol, bjtPnpSymbol } from "./bjt";
import { contactorSymbol } from "./contactor";
import {
  controlCoilSymbol,
  drivenContactSymbol,
  gostControlCoilSymbol,
} from "./controls";
import { dcVoltageSourceSymbol } from "./dcVoltageSource";
import { diodeSymbol } from "./diode";
import { fuseSymbol } from "./fuse";
import {
  gostExposedPart,
  gostInductionMotor,
  gostPmdcMotor,
  gostPushButtonNc,
  gostPushButtonNo,
  gostRelay,
  gostSwitch,
} from "./gost";
import { inductorSymbol } from "./inductor";
import { pmdcMotorSymbol } from "./motor";
import {
  earthElectrodeSymbol,
  exposedPartSymbol,
  rcdFourPoleSymbol,
  rcdTwoPoleSymbol,
} from "./protection";
import {
  emergencyStopSymbol,
  keySwitchSymbol,
  limitSwitchSymbol,
  selectorSwitchSymbol,
  changeoverSwitchSymbol,
  pushButtonChangeoverSymbol,
} from "./operatorContacts";
import { pushButtonNcSymbol, pushButtonNoSymbol } from "./pushButton";
import { relaySpdtSymbol } from "./relay";
import { frequencyConverterSymbol } from "./converter";
import {
  ledSymbol,
  mosfetNSymbol,
  operationalAmplifierSymbol,
  zenerDiodeSymbol,
} from "./semiconductors";
import {
  buzzerSymbol,
  indicatorSymbol,
  lampSymbol,
  solenoidSymbol,
  valveSymbol,
} from "./loads";
import {
  flasherRelaySymbol,
  offDelayRelaySymbol,
  onDelayRelaySymbol,
  onOffDelayRelaySymbol,
  pulseOffRelaySymbol,
  pulseOnRelaySymbol,
  starDeltaRelaySymbol,
  controlOffDelayRelaySymbol,
  controlPulseRelaySymbol,
} from "./timeRelay";
import { resistorSymbol } from "./resistor";
import { switchSpstSymbol } from "./switch";
import {
  breakerThreePoleSymbol,
  contactorThreePoleSymbol,
  inductionMotorThreePhaseSymbol,
  inductionMotorThreeTerminalSymbol,
  thermalOverloadThreePoleSymbol,
  threePhaseLoadDeltaSymbol,
  threePhaseLoadStarSymbol,
  transformerThreePhaseSymbol,
} from "./threePhase";
import type { SymbolDefinition } from "./types";
export {
  DEFAULT_TEXT_HEIGHT,
  symbolTextHalfWidth,
  symbolTextPixels,
} from "./types";
import { voltmeterSymbol } from "./voltmeter";

export type {
  LocalPoint,
  OperatingArea,
  SymbolDefinition,
  SymbolPrimitive,
} from "./types";

export type SymbolRegistry = Readonly<
  Partial<Record<ComponentTypeId, SymbolDefinition>>
>;

/**
 * Visual symbols are added when the editor supports a device. The Engine catalog
 * may include devices that are not yet placeable in the UI.
 */
export const symbols: SymbolRegistry = {
  resistor: resistorSymbol,
  dc_voltage_source: dcVoltageSourceSymbol,
  ac_voltage_source: acVoltageSourceSymbol,
  three_phase_source_star: threePhaseStarSymbol,
  three_phase_source_delta: threePhaseDeltaSymbol,
  ac_voltmeter: acVoltmeterSymbol,
  ac_ammeter: acAmmeterSymbol,
  wattmeter: wattmeterSymbol,
  capacitor: capacitorSymbol,
  inductor: inductorSymbol,
  relay_spdt: relaySpdtSymbol,
  limit_switch: limitSwitchSymbol,
  emergency_stop: emergencyStopSymbol,
  selector_switch: selectorSwitchSymbol,
  switch_changeover: changeoverSwitchSymbol,
  push_button_changeover: pushButtonChangeoverSymbol,
  key_switch: keySwitchSymbol,
  lamp: lampSymbol,
  indicator: indicatorSymbol,
  solenoid: solenoidSymbol,
  valve: valveSymbol,
  buzzer: buzzerSymbol,
  frequency_converter: frequencyConverterSymbol,
  led: ledSymbol,
  zener_diode: zenerDiodeSymbol,
  mosfet_n: mosfetNSymbol,
  operational_amplifier: operationalAmplifierSymbol,
  relay_on_delay: onDelayRelaySymbol,
  relay_off_delay: offDelayRelaySymbol,
  relay_pulse_on: pulseOnRelaySymbol,
  relay_pulse_off: pulseOffRelaySymbol,
  relay_on_off_delay: onOffDelayRelaySymbol,
  relay_flasher: flasherRelaySymbol,
  relay_star_delta: starDeltaRelaySymbol,
  relay_control_off_delay: controlOffDelayRelaySymbol,
  relay_control_pulse: controlPulseRelaySymbol,
  fuse: fuseSymbol,
  pmdc_motor: pmdcMotorSymbol,
  contactor_three_pole: contactorThreePoleSymbol,
  breaker_three_pole: breakerThreePoleSymbol,
  earth_electrode: earthElectrodeSymbol,
  exposed_part: exposedPartSymbol,
  rcd_two_pole: rcdTwoPoleSymbol,
  rcd_four_pole: rcdFourPoleSymbol,
  thermal_overload_three_pole: thermalOverloadThreePoleSymbol,
  induction_motor_three_phase: inductionMotorThreePhaseSymbol,
  induction_motor_three_terminal: inductionMotorThreeTerminalSymbol,
  transformer_three_phase: transformerThreePhaseSymbol,
  three_phase_load_star: threePhaseLoadStarSymbol,
  three_phase_load_delta: threePhaseLoadDeltaSymbol,
  voltmeter: voltmeterSymbol,
  ammeter: ammeterSymbol,
  switch_spst: switchSpstSymbol,
  push_button_no: pushButtonNoSymbol,
  push_button_nc: pushButtonNcSymbol,
  contactor: contactorSymbol,
  control_coil: controlCoilSymbol,
  time_relay_coil: timeRelayCoilSymbol,
  driven_contact_no: drivenContactSymbol("driven_contact_no"),
  driven_contact_nc: drivenContactSymbol("driven_contact_nc"),
  driven_contact_changeover: drivenContactSymbol("driven_contact_changeover"),
  diode: diodeSymbol,
  bjt_npn: bjtNpnSymbol,
  bjt_pnp: bjtPnpSymbol,
};

export const symbolRegistries = {
  iec: symbols,
  gost: {
    ...symbols,
    pmdc_motor: gostPmdcMotor,
    induction_motor_three_phase: gostInductionMotor,
    switch_spst: gostSwitch,
    push_button_no: gostPushButtonNo,
    push_button_nc: gostPushButtonNc,
    relay_spdt: gostRelay,
    control_coil: gostControlCoilSymbol,
    driven_contact_no: drivenContactSymbol("driven_contact_no"),
    driven_contact_nc: drivenContactSymbol("driven_contact_nc"),
    driven_contact_changeover: drivenContactSymbol("driven_contact_changeover"),
    exposed_part: gostExposedPart,
  },
} satisfies Record<string, SymbolRegistry>;

export type SymbolStandard = keyof typeof symbolRegistries;

/** Returns a drawing symbol or explains why a component cannot be placed yet. */
export function symbolFor(
  typeId: ComponentTypeId,
  registry: SymbolRegistry = symbols,
): SymbolDefinition {
  const symbol = registry[typeId];
  if (!symbol) {
    throw new Error(`No UI symbol is registered for component type ${typeId}.`);
  }
  return symbol;
}
