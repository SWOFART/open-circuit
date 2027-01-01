import type { Diagnostic } from "../generated/Diagnostic";
import type { DraftEvaluation } from "./units";

// User-facing prose lives in the UI. The Engine sends only stable keys.
export const MESSAGE_CATALOGUE: Readonly<Record<string, string>> = {
  // The theme control.
  "theme.label": "Theme",
  "theme.mode.system": "System",
  "theme.mode.light": "Light",
  "theme.mode.dark": "Dark",
  // The history panel.
  "history.heading": "History",
  "history.dropped": "Older entries were dropped: the last {limit} are kept.",
  "history.empty": "No edits yet.",
  "history.listLabel": "Edits, newest first",
  "history.undoneMark": " (undone)",
  // The search field of the canvas.
  "search.label": "Search the drawing",
  "search.placeholder": "Search parts, rails and notes",
  "search.resultsLabel": "Search results",
  "search.nothingFound": "Nothing found",
  "search.kind.component": "Part",
  "search.kind.rail": "Rail",
  "search.kind.note": "Note",
  // The window of keyboard shortcuts.
  "shortcuts.title": "Keyboard shortcuts",
  "shortcuts.groupsLabel": "Shortcuts by group",
  "shortcuts.or": " or ",
  "shortcuts.close": "Close",
  "shortcuts.group.File": "File",
  "shortcuts.group.Edit": "Edit",
  "shortcuts.group.Transform": "Transform",
  "shortcuts.group.Find": "Find",
  "shortcuts.group.Parts": "Parts",
  "shortcuts.group.Wiring": "Wiring",
  "shortcuts.group.View": "View",
  "shortcuts.group.Help": "Help",
  "component.limitSwitch.name": "Limit switch",
  "component.limitSwitch.keywords": "travel limit sensor momentary",
  "component.emergencyStop.name": "Emergency stop",
  "component.emergencyStop.keywords": "mushroom latch reset",
  "component.selectorSwitch.name": "Selector switch",
  "component.selectorSwitch.keywords": "selector three position center off",
  "component.keySwitch.name": "Key switch",
  "component.keySwitch.keywords": "key maintained contact",
  "component.switchChangeover.name": "Change-over switch",
  "component.switchChangeover.keywords":
    "umschalter changeover toggle two position throw",
  "component.pushButtonChangeover.name": "Push button (change-over)",
  "component.pushButtonChangeover.keywords":
    "wechsler taster changeover momentary spring return",
  "component.operatorContact.closedResistance": "Closed contact resistance",
  "component.operatorContact.initialPosition": "Initial position",
  "component.lamp.name": "Lamp",
  "component.lamp.keywords": "lamp bulb light indicator",
  "component.indicator.name": "Indicator light",
  "component.indicator.keywords": "pilot signal light indicator",
  "component.solenoid.name": "Solenoid",
  "component.solenoid.keywords": "solenoid electromagnet coil actuator",
  "component.valve.name": "Solenoid valve",
  "component.valve.keywords": "valve solenoid pneumatic hydraulic actuator",
  "component.buzzer.name": "Buzzer",
  "component.buzzer.keywords": "buzzer horn alarm sounder",
  "component.frequencyConverter.name": "Frequency converter",
  "component.frequencyConverter.keywords":
    "converter inverter drive vfd frequency three phase",
  "component.load.converterInputResistance": "Input resistance",
  "component.load.converterEnable": "Enable voltage",
  "component.load.converterOutput": "Output voltage (RMS)",
  "component.load.converterFrequency": "Output frequency",
  "component.load.converterOutputResistance": "Output resistance",
  "component.led.name": "LED",
  "component.led.keywords": "led light emitting diode indicator",
  "component.zenerDiode.name": "Zener diode",
  "component.zenerDiode.keywords":
    "zener diode reference clamp regulator breakdown",
  "component.mosfetN.name": "N-channel MOSFET",
  "component.mosfetN.keywords": "mosfet transistor fet switch n channel",
  "component.operationalAmplifier.name": "Operational amplifier",
  "component.operationalAmplifier.keywords":
    "operational amplifier op amp comparator follower",
  "component.load.saturationCurrent": "Saturation current",
  "component.load.idealityFactor": "Ideality factor",
  "component.load.litCurrent": "Lit current",
  "component.load.breakdownVoltage": "Breakdown voltage",
  "component.load.breakdownResistance": "Breakdown resistance",
  "component.load.gateThreshold": "Gate threshold voltage",
  "component.load.mosfetGain": "Transconductance parameter",
  "component.load.openLoopGain": "Open-loop gain",
  "component.load.outputLimit": "Output limit",
  "component.load.amplifierOutputResistance": "Output resistance",
  "component.load.resistance": "Resistance",
  "component.load.inductance": "Inductance",
  "component.load.pickupCurrent": "Pickup current",
  "component.load.dropoutCurrent": "Dropout current",
  "component.load.threshold": "Threshold voltage",
  "component.onDelayRelay.name": "On-delay relay",
  "component.offDelayRelay.name": "Off-delay relay",
  "component.onDelayRelay.keywords": "timer on delay relay",
  "component.offDelayRelay.keywords": "timer off delay relay",
  "component.timeRelay.coilResistance": "Coil resistance",
  "component.timeRelay.pickupCurrent": "Pickup current",
  "component.timeRelay.dropoutCurrent": "Dropout current",
  "component.timeRelay.closedResistance": "Closed contact resistance",
  "component.timeRelay.delay": "Delay",
  "component.timeRelay.pulse": "Pulse duration",
  "component.timeRelay.onDelay": "On-delay",
  "component.timeRelay.offDelay": "Off-delay",
  "component.timeRelay.onPhase": "Closed time",
  "component.timeRelay.offPhase": "Open time",
  "component.timeRelay.star": "Star time",
  "component.timeRelay.changeover": "Changeover pause",
  "component.starDeltaRelay.name": "Star-delta relay",
  "component.starDeltaRelay.keywords": "timer star delta wye starter relay",
  "component.timeRelay.controlResistance": "Control input resistance",
  "component.timeRelay.controlPickupCurrent": "Control pickup current",
  "component.timeRelay.controlDropoutCurrent": "Control dropout current",
  "component.controlOffDelayRelay.name": "Off-delay relay with control input",
  "component.controlOffDelayRelay.keywords":
    "timer off delay control input b1 relay",
  "component.controlPulseRelay.name": "Pulse relay with control input",
  "component.controlPulseRelay.keywords": "timer pulse control input b1 relay",
  "component.timeRelay.startWithPulse": "First phase",
  "component.timeRelay.startWithPulseHint":
    "Closed starts the cycle with the output closed; open starts it with a pause.",
  "component.flasherRelay.name": "Flasher relay",
  "component.flasherRelay.keywords": "timer flasher blink cyclic relay",
  "component.pulseOnRelay.name": "Pulse-on-energization relay",
  "component.pulseOnRelay.keywords": "timer pulse interval relay",
  "component.pulseOffRelay.name": "Pulse-on-de-energization relay",
  "component.pulseOffRelay.keywords": "timer trailing pulse relay",
  "component.onOffDelayRelay.name": "On- and off-delay relay",
  "component.onOffDelayRelay.keywords": "timer on off delay relay",
  "drawing.documentation": "Drawing documentation",
  "drawing.titleBlock": "Title block",
  "drawing.title": "Title",
  "drawing.number": "Drawing number",
  "drawing.revision": "Revision",
  "drawing.author": "Author",
  "drawing.company": "Company",
  "drawing.date": "Date",
  "drawing.useToday": "Use today's date",
  "drawing.export": "Export drawing",
  "drawing.pageSize": "Page size",
  "drawing.autoSize": "Automatic",
  "drawing.preview": "Drawing and title block preview",
  "drawing.materials": "Bill of materials",
  "drawing.emptyMaterials": "The drawing has no components.",
  "drawing.terminalStrips": "Terminal strips",
  "drawing.unset": "Unset",
  "drawing.sheets": "Sheets",
  "drawing.activeSheet": "Current sheet",
  "drawing.fitSheet": "Fit sheet",
  "drawing.moveSheetEarlier": "Move sheet earlier",
  "drawing.moveSheetLater": "Move sheet later",
  "drawing.removeSheet": "Remove sheet",
  "drawing.addSheet": "Add sheet",
  "drawing.applySheet": "Apply sheet",
  "drawing.cancelSheet": "Cancel",
  "drawing.sheetName": "Sheet name",
  "drawing.sheetX": "Origin X (grid units)",
  "drawing.sheetY": "Origin Y (grid units)",
  "drawing.exportFolder": "Sheets exported to",
  "diagnostic.objectOutsideSheets": "An object is outside all sheets.",
  "diagnostic.objectCrossesSheetEdge":
    "A component crosses the printable border of its sheet.",
  "component.resistor.keywords": "resistance ohm load",
  "component.dcVoltageSource.keywords":
    "battery supply power source direct current dc",
  "component.acVoltageSource.keywords":
    "alternating current ac mains generator sine",
  "component.threePhaseSourceStar.keywords":
    "three phase 3 phase mains supply wye",
  "component.threePhaseSourceDelta.keywords":
    "three phase 3 phase mains supply triangle",
  "component.acVoltmeter.keywords": "meter measure alternating rms volt",
  "component.acAmmeter.keywords": "meter measure alternating rms current amp",
  "component.wattmeter.keywords": "power meter measure watt active reactive",
  "component.capacitor.keywords": "condenser farad",
  "component.inductor.keywords": "coil choke henry",
  "component.relaySpdt.keywords": "relay changeover coil contact",
  "component.fuse.keywords": "protection overcurrent breaker",
  "component.pmdcMotor.keywords": "motor load drive machine permanent magnet",
  "component.voltmeter.keywords": "meter measure volt",
  "component.ammeter.keywords": "meter measure current amp",
  "component.switchSpst.keywords": "toggle on off lever",
  "component.pushButtonNo.keywords": "button start momentary normally open",
  "component.pushButtonNc.keywords": "button stop momentary normally closed",
  "component.contactor.keywords": "relay starter coil contact",
  "component.controlCoil.keywords": "relay starter coil contact",
  "component.timeRelayCoil.keywords":
    "time timer delay pulse flasher blink star delta relay coil",
  "component.timeRelay.function": "Relay type",
  "component.timeRelay.time": "Time",
  "component.timeRelay.secondTime": "Second time",
  "component.drivenContactNo.keywords": "linked relay contact normally open NO",
  "component.drivenContactNc.keywords":
    "linked relay contact normally closed NC",
  "component.drivenContactChangeover.keywords": "linked relay changeover SPDT",
  "component.diode.keywords": "rectifier semiconductor",
  "component.bjtNpn.keywords": "transistor bipolar semiconductor",
  "component.bjtPnp.keywords": "transistor bipolar semiconductor",
  "category.sources": "Sources",
  "category.passive": "Passive",
  "category.protection": "Protection",
  "category.switching": "Switching and control",
  "category.measurement": "Measurement",
  "category.motors_and_loads": "Motors and loads",
  "category.semiconductors": "Semiconductors",
  "category.favorites": "Favorites",
  "category.recent": "Recent",
  "component.resistor.name": "Resistor",
  "component.resistor.resistance": "Resistance",
  "component.dcVoltageSource.name": "DC voltage source",
  "component.dcVoltageSource.voltage": "Voltage",
  "component.dcVoltageSource.internalResistance": "Internal resistance",
  "component.acVoltageSource.name": "AC voltage source",
  "component.acVoltageSource.voltageRms": "RMS voltage",
  "component.acVoltageSource.frequency": "Frequency",
  "component.acVoltageSource.phaseOffset": "Phase offset",
  "component.acVoltageSource.internalResistance": "Internal resistance",
  "component.threePhaseSourceStar.name": "Three-phase star source",
  "component.threePhaseSourceStar.phaseVoltageRms": "Phase RMS voltage",
  "component.threePhaseSourceStar.frequency": "Frequency",
  "component.threePhaseSourceStar.phaseOffset": "Phase offset",
  "component.threePhaseSourceStar.internalResistance": "Internal resistance",
  "component.threePhaseSourceStar.reversedSequence": "Reversed phase sequence",
  "component.threePhaseSourceDelta.name": "Three-phase delta source",
  "component.threePhaseSourceDelta.lineVoltageRms": "Line RMS voltage",
  "component.threePhaseSourceDelta.frequency": "Frequency",
  "component.threePhaseSourceDelta.phaseOffset": "Phase offset",
  "component.threePhaseSourceDelta.internalResistance": "Internal resistance",
  "component.threePhaseSourceDelta.reversedSequence": "Reversed phase sequence",
  "component.acVoltmeter.name": "AC voltmeter",
  "component.acVoltmeter.inputResistance": "Input resistance",
  "component.acVoltmeter.frequency": "Measurement frequency",
  "component.acAmmeter.name": "AC ammeter",
  "component.acAmmeter.burdenResistance": "Burden resistance",
  "component.acAmmeter.frequency": "Measurement frequency",
  "component.contactorThreePole.name": "Three-pole contactor",
  "component.contactorThreePole.keywords":
    "three phase power contact switching starter",
  "component.contactorThreePole.coilResistance": "Coil resistance",
  "component.contactorThreePole.coilInductance": "Coil inductance",
  "component.contactorThreePole.pickupCurrent": "Pickup RMS current",
  "component.contactorThreePole.dropoutCurrent": "Dropout RMS current",
  "component.contactorThreePole.coilSense": "Coil detector time constant",
  "component.contactorThreePole.closedContactResistance":
    "Closed contact resistance",
  "component.breakerThreePole.name": "Three-pole breaker",
  "component.breakerThreePole.keywords": "three phase switch overcurrent trip",
  "component.breakerThreePole.closedContactResistance":
    "Closed contact resistance",
  "component.breakerThreePole.instantaneousTrip": "Instantaneous trip current",
  "component.breakerThreePole.initialClosed": "Initial position",
  "component.breakerThreePole.curveClass":
    "Trip class (0 instantaneous only, 1 B, 2 C, 3 D)",
  "component.breakerThreePole.ratedCurrent": "Rated current (classes B, C, D)",
  "component.breakerThreePole.thermalSense":
    "Thermal detector time constant (classes B, C, D)",
  "component.breakerThreePole.tripScale":
    "Thermal trip scale (classes B, C, D)",
  "component.breakerThreePole.cool": "Cooling time constant (classes B, C, D)",
  "component.thermalOverloadThreePole.name":
    "Three-pole thermal overload relay",
  "component.thermalOverloadThreePole.keywords":
    "three phase protection motor starter thermal trip",
  "component.thermalOverloadThreePole.closedContactResistance":
    "Closed auxiliary contact resistance",
  "component.thermalOverloadThreePole.senseResistance":
    "Phase sensing resistance",
  "component.thermalOverloadThreePole.ratedCurrent": "Rated phase current",
  "component.thermalOverloadThreePole.thermalSense":
    "Thermal detector time constant",
  "component.thermalOverloadThreePole.tripScale": "Trip delay scale",
  "component.thermalOverloadThreePole.cool": "Cooling time constant",
  "component.thermalOverloadThreePole.resetDose":
    "Maximum thermal dose for reset",
  "component.inductionMotorThreePhase.name": "Three-phase induction motor",
  "component.inductionMotorThreePhase.keywords": "asynchronous squirrel cage",
  "component.inductionMotorThreePhase.statorResistance": "Stator resistance",
  "component.inductionMotorThreePhase.rotorResistance": "Rotor resistance",
  "component.inductionMotorThreePhase.statorLeakage":
    "Stator leakage inductance",
  "component.inductionMotorThreePhase.rotorLeakage": "Rotor leakage inductance",
  "component.inductionMotorThreePhase.magnetizing": "Magnetizing inductance",
  "component.inductionMotorThreePhase.polePairs": "Pole pairs",
  "component.inductionMotorThreePhase.inertia": "Rotor inertia",
  "component.inductionMotorThreePhase.friction": "Viscous friction",
  "component.inductionMotorThreePhase.loadTorque": "Load torque",
  "component.inductionMotorThreeTerminal.name":
    "Three-phase induction motor (T1, T2, T3, PE)",
  "component.inductionMotorThreeTerminal.keywords":
    "asynchronous squirrel cage three terminal star delta frame protective earth",
  "component.inductionMotorThreeTerminal.statorResistance": "Stator resistance",
  "component.inductionMotorThreeTerminal.rotorResistance": "Rotor resistance",
  "component.inductionMotorThreeTerminal.statorLeakage":
    "Stator leakage inductance",
  "component.inductionMotorThreeTerminal.rotorLeakage":
    "Rotor leakage inductance",
  "component.inductionMotorThreeTerminal.magnetizing": "Magnetizing inductance",
  "component.inductionMotorThreeTerminal.polePairs": "Pole pairs",
  "component.inductionMotorThreeTerminal.inertia": "Rotor inertia",
  "component.inductionMotorThreeTerminal.friction": "Viscous friction",
  "component.inductionMotorThreeTerminal.loadTorque": "Load torque",
  "component.inductionMotorThreeTerminal.windingConnection":
    "Winding connection",
  "component.inductionMotorThreeTerminal.frequency": "Measurement frequency",
  "component.inductionMotorThreeTerminal.touchVoltageLimit":
    "Touch voltage limit",
  "component.transformerThreePhase.name": "Three-phase transformer",
  "component.transformerThreePhase.keywords": "coupled winding turns ratio",
  "component.transformerThreePhase.turnsRatio":
    "Primary-to-secondary turns ratio",
  "component.transformerThreePhase.primaryResistance":
    "Primary winding resistance",
  "component.transformerThreePhase.secondaryResistance":
    "Secondary winding resistance",
  "component.transformerThreePhase.primaryLeakage":
    "Primary leakage inductance",
  "component.transformerThreePhase.secondaryLeakage":
    "Secondary leakage inductance",
  "component.transformerThreePhase.magnetizing": "Magnetizing inductance",
  "safety.teachingNote":
    "A simulation for teaching, not a safety statement or a claim of compliance with any standard.",
  "component.rcdTwoPole.name": "Residual-current device, 2 poles",
  "component.rcdTwoPole.keywords": "RCD RCCB GFCI FI fault current protection",
  "component.rcdTwoPole.ratedResidualCurrent": "Rated residual current",
  "component.rcdTwoPole.tripTimeAtRated": "Trip time at rated current",
  "component.rcdTwoPole.residualSense": "Residual detector time constant",
  "component.rcdTwoPole.closedContactResistance": "Closed contact resistance",
  "component.rcdTwoPole.initialClosed": "Initially closed",
  "component.rcdFourPole.name": "Residual-current device, 4 poles",
  "component.rcdFourPole.keywords":
    "RCD RCCB FI fault current protection three phase",
  "component.rcdFourPole.ratedResidualCurrent": "Rated residual current",
  "component.rcdFourPole.tripTimeAtRated": "Trip time at rated current",
  "component.rcdFourPole.residualSense": "Residual detector time constant",
  "component.rcdFourPole.closedContactResistance": "Closed contact resistance",
  "component.rcdFourPole.initialClosed": "Initially closed",
  "component.earthElectrode.name": "Earth electrode",
  "component.earthElectrode.keywords":
    "ground earthing protective earth PE rod",
  "component.earthElectrode.earthResistance": "Earth resistance",
  "component.exposedPart.name": "Exposed part",
  "component.exposedPart.keywords":
    "frame housing enclosure touch voltage hazard body",
  "component.exposedPart.frequency": "Measurement frequency",
  "component.exposedPart.touchVoltageLimit": "Touch voltage limit",
  "component.threePhaseLoadStar.name": "Three-phase star load",
  "component.threePhaseLoadStar.keywords": "wye load impedance",
  "component.threePhaseLoadStar.phase1Resistance": "Branch 1 resistance",
  "component.threePhaseLoadStar.phase1Inductance": "Branch 1 inductance",
  "component.threePhaseLoadStar.phase2Resistance": "Branch 2 resistance",
  "component.threePhaseLoadStar.phase2Inductance": "Branch 2 inductance",
  "component.threePhaseLoadStar.phase3Resistance": "Branch 3 resistance",
  "component.threePhaseLoadStar.phase3Inductance": "Branch 3 inductance",
  "component.threePhaseLoadDelta.name": "Three-phase delta load",
  "component.threePhaseLoadDelta.keywords": "delta load impedance",
  "component.threePhaseLoadDelta.phase1Resistance": "Branch 1 resistance",
  "component.threePhaseLoadDelta.phase1Inductance": "Branch 1 inductance",
  "component.threePhaseLoadDelta.phase2Resistance": "Branch 2 resistance",
  "component.threePhaseLoadDelta.phase2Inductance": "Branch 2 inductance",
  "component.threePhaseLoadDelta.phase3Resistance": "Branch 3 resistance",
  "component.threePhaseLoadDelta.phase3Inductance": "Branch 3 inductance",
  "component.breakerThreePole.initialClosedHint":
    "The breaker starts open by default.",
  "component.wattmeter.name": "Wattmeter",
  "component.wattmeter.inputResistance": "Input resistance",
  "component.wattmeter.burdenResistance": "Burden resistance",
  "component.wattmeter.frequency": "Measurement frequency",
  "component.capacitor.name": "Capacitor",
  "component.capacitor.capacitance": "Capacitance",
  "component.capacitor.initialVoltage": "Initial voltage",
  "component.inductor.name": "Inductor",
  "component.inductor.inductance": "Inductance",
  "component.inductor.initialCurrent": "Initial current",
  "component.relaySpdt.name": "SPDT relay",
  "component.relaySpdt.coilResistance": "Coil resistance",
  "component.relaySpdt.coilInductance": "Coil inductance",
  "component.relaySpdt.pickupCurrent": "Pickup current",
  "component.relaySpdt.dropoutCurrent": "Dropout current",
  "component.relaySpdt.closedContactResistance": "Closed contact resistance",
  "component.fuse.name": "Fuse",
  "component.fuse.intactResistance": "Intact resistance",
  "component.fuse.tripI2t": "I²t trip threshold",
  "component.pmdcMotor.name": "DC motor",
  "component.pmdcMotor.armatureResistance": "Armature resistance",
  "component.pmdcMotor.armatureInductance": "Armature inductance",
  "component.pmdcMotor.motorConstant": "Motor constant",
  "component.pmdcMotor.rotorInertia": "Rotor inertia",
  "component.pmdcMotor.viscousFriction": "Viscous friction",
  "component.pmdcMotor.loadTorque": "Load torque",
  "component.pmdcMotor.initialAngularVelocity": "Initial angular velocity",
  "component.pmdcMotor.initialArmatureCurrent": "Initial armature current",
  "component.voltmeter.name": "Voltmeter",
  "component.voltmeter.inputResistance": "Input resistance",
  "component.ammeter.name": "Ammeter",
  "component.ammeter.burdenResistance": "Burden resistance",
  "component.switchSpst.name": "Switch",
  "component.switchSpst.closedResistance": "Closed resistance",
  "component.switchSpst.initialClosed": "Initial position",
  "component.switchSpst.initialClosedHint":
    "The position when a simulation starts. The switch can be moved while it runs; that never changes the circuit you draw.",
  "component.pushButtonNo.name": "Push button (normally open)",
  "component.pushButtonNo.closedResistance": "Closed resistance",
  "component.pushButtonNc.name": "Push button (normally closed)",
  "component.pushButtonNc.closedResistance": "Closed resistance",
  "component.contactor.name": "Contactor",
  "component.controlCoil.name": "Control coil",
  "component.timeRelayCoil.name": "Time relay",
  "component.drivenContactNo.name": "Driven normally open contact",
  "component.drivenContactNc.name": "Driven normally closed contact",
  "component.drivenContactChangeover.name": "Driven changeover contact",
  "component.contactor.coilResistance": "Coil resistance",
  "component.contactor.coilInductance": "Coil inductance",
  "component.contactor.pickupCurrent": "Pickup current",
  "component.contactor.dropoutCurrent": "Dropout current",
  "component.contactor.closedContactResistance": "Closed contact resistance",
  "component.diode.name": "Diode",
  "component.diode.saturationCurrent": "Saturation current",
  "component.diode.emissionCoefficient": "Emission coefficient",
  "component.bjtNpn.name": "NPN transistor",
  "component.bjtNpn.saturationCurrent": "Saturation current",
  "component.bjtNpn.forwardBeta": "Forward beta",
  "component.bjtNpn.reverseBeta": "Reverse beta",
  "component.bjtPnp.name": "PNP transistor",
  "component.bjtPnp.saturationCurrent": "Saturation current",
  "component.bjtPnp.forwardBeta": "Forward beta",
  "component.bjtPnp.reverseBeta": "Reverse beta",
  "assignment.error.malformed": "The file is not a valid assignment.",
  "assignment.error.unsupportedVersion":
    "This assignment file version is not supported.",
  "assignment.error.unknownField":
    "This field is not part of the assignment format.",
  "assignment.error.invalidField": "This value is not valid.",
  "assignment.error.duplicateId": "This ID is already used.",
  "assignment.error.unknownReference":
    "This refers to a part, part type, or signal that the starting circuit does not have.",
  "assignment.error.taskMismatch":
    "This does not fit the kind of task, or a field the task needs is missing.",
  "assignment.error.tooLarge":
    "There are too many entries, or the file is too large.",
  "check.value.pass": "The value is within the tolerance.",
  "check.value.fail": "The value is outside the tolerance.",
  "check.value.notEvaluated": "The value could not be checked.",
  "check.range.pass": "The value stayed within the range.",
  "check.range.fail": "The value left the range.",
  "check.range.notEvaluated": "The range could not be checked.",
  "check.deviceState.pass": "The part is in the expected state.",
  "check.deviceState.fail": "The part is not in the expected state.",
  "check.deviceState.notEvaluated": "The state could not be checked.",
  "check.componentCount.pass": "The number of parts is right.",
  "check.componentCount.fail": "The number of parts is wrong.",
  "check.componentCount.notEvaluated": "The parts could not be counted.",
  "check.locked.pass": "The locked parts are unchanged.",
  "check.locked.fail": "A locked part was changed or removed.",
  "check.outcome.passed": "Every check passed.",
  "check.outcome.partial": "Some checks passed.",
  "check.outcome.failed": "The circuit does not meet the task.",
  "check.outcome.notEvaluated": "The circuit could not be checked.",
  "diagnosis.entry.correct": "That part has that fault.",
  "diagnosis.entry.wrongKind": "That part is faulty, but not in that way.",
  "diagnosis.entry.incorrect": "That part has no fault.",
  "diagnosis.fault.found": "You found this fault.",
  "diagnosis.fault.missed": "You did not find this fault.",
  "diagnosis.outcome.passed": "You found every fault and named no wrong one.",
  "diagnosis.outcome.partial": "You found part of the problem.",
  "diagnosis.outcome.failed": "None of your findings were right.",
  "diagnostic.invalidFault":
    "A fault names a missing part, a kind of fault the part cannot have, or a value outside its range.",
  "diagnostic.invalidSchemaVersion":
    "The circuit file version is not supported.",
  "diagnostic.invalidGeometry":
    "The circuit geometry is invalid. Check the marked pin positions, wire segments, and junctions.",
  "diagnostic.invalidRailName":
    "Use a DC rail name of 1–32 ASCII letters, digits, underscores, plus or minus signs; begin with a letter or digit.",
  "diagnostic.duplicateRailName":
    "DC rail names must be unique in this document.",
  "diagnostic.railLimitExceeded":
    "The document exceeds the DC rail count or connection-work limit.",
  "diagnostic.unsupportedAssignmentRails":
    "DC rails are not supported in assignments yet.",
  "diagnostic.unsupportedAssignmentDocumentation":
    "Assignments hold no documentation (designators, wire numbers, terminals, notes, sheets).",
  "diagnostic.invalidDesignator":
    "A designator must be one to three capital letters followed by a number, such as K1 or Q12.",
  "diagnostic.duplicateDesignator": "Two components share the same designator.",
  "diagnostic.invalidWireNumber":
    "A wire number must be 1–16 ASCII letters, digits or + . _ - characters.",
  "diagnostic.wireNumberOnDifferentNets":
    "The same wire number appears on separate conductors.",
  "diagnostic.netHasTwoWireNumbers":
    "One conductor carries more than one wire number.",
  "diagnostic.wireNumberOnUnconnectedWire":
    "A numbered conductor does not connect to any component pin.",
  "diagnostic.invalidTerminal":
    "A terminal needs a strip name such as X1 and a label of 1–8 ASCII letters, digits or + . _ - characters.",
  "diagnostic.duplicateTerminal":
    "Two terminals share a strip and label or the same point.",
  "diagnostic.invalidNote":
    "A note must be 1–500 characters on at most 10 lines, without control characters.",
  "diagnostic.invalidTitleBlock":
    "A title-block field is too long or contains control characters.",
  "diagnostic.invalidSheet":
    "A sheet name must be 1–32 characters without control characters.",
  "diagnostic.overlappingSheets": "Two drawing sheets overlap.",
  "diagnostic.unknownDocumentationTarget":
    "Documentation refers to a component or wire that does not exist.",
  "diagnostic.documentationLimitExceeded":
    "The document exceeds a documentation limit (designators, wire numbers, terminals, notes or sheets).",
  "diagnostic.invalidParameter":
    "A component parameter is out of range. Enter a value within the part’s allowed range.",
  "diagnostic.duplicateId": "Two circuit objects share the same ID.",
  "diagnostic.unknownComponentType":
    "The circuit has an unknown component type.",
  "diagnostic.unknownPin": "A component has a missing or unexpected pin.",
  "diagnostic.detachedReferenceMarker":
    "A ground marker is not placed on a wire or pin. Move it onto the conductor it should reference.",
  "diagnostic.noEarthPath":
    "An exposed part has no path to earth, so its touch voltage cannot be read. Add an earth electrode or a ground marker.",
  "diagnostic.exposedPartNotBonded":
    "An exposed part is not connected to a protective earth conductor.",
  "diagnostic.noGroundReference":
    "A connected part of the circuit has no ground marker. Add a reference marker to that part of the circuit.",
  "diagnostic.unconnectedWire": "This wire is not connected to any component.",
  "diagnostic.floatingNode":
    "A node is not connected to any reference. Check the highlighted connections and remove stray wires or connect them to a pin.",
  "diagnostic.shortCircuit":
    "An ideal source is short-circuited. Remove the direct connection between the indicated source terminals.",
  "diagnostic.inconsistentIdealConstraint":
    "Ideal voltage sources in a loop conflict with each other. Check the indicated sources for opposing or mismatched voltages.",
  "diagnostic.inconsistentState":
    "The circuit cannot preserve a stored current or voltage. Check for an interrupted motor or inductor current path, or conflicting capacitor voltages.",
  "diagnostic.singularSystem":
    "The circuit cannot be solved as drawn. Check for missing return paths or conflicting ideal parts.",
  "diagnostic.eventChatter":
    "A relay or fuse changes state again and again at the same instant, so the circuit cannot settle. Check the control wiring and switching thresholds.",
  "diagnostic.nonFiniteState":
    "A device state, such as a fuse's accumulated I²t or a motor's speed, became too large to represent. Check the indicated device values and supply.",
  "diagnostic.nonConvergence":
    "The nonlinear circuit did not converge. Check the indicated part values and sources.",
  "diagnostic.modelRangeExceeded":
    "A junction exceeds the supported model range. Check the indicated junction and reduce its driving voltage or current.",
  "diagnostic.stepAccuracyLimited":
    "The circuit is too fast for the available internal step limit; simulation accuracy may be limited.",
  "diagnostic.ambiguousProbe": "More than one conductor crosses this point.",
  "diagnostic.unconnectedProbe": "This probe is not connected.",
  "diagnostic.incomparableProbeReferences":
    "The probes have different voltage references.",
  "diagnostic.unsupportedProbeTarget":
    "This terminal or conductor current is unavailable.",
  "diagnostic.ambiguousConductorCurrent":
    "Current cannot be determined on this parallel conductor path.",
  "diagnostic.resistanceUnavailable":
    "Resistance mode requires a source-free network of resistors.",
  "diagnostic.staleRun":
    "The result belongs to an earlier calculation and was ignored.",
  "diagnostic.staleDocumentRevision":
    "The circuit changed while this update was in progress, so it was ignored.",
  "shortcut.file.new": "New document",
  "shortcut.file.open": "Open a project",
  "shortcut.file.save": "Save",
  "shortcut.file.saveAs": "Save as",
  "shortcut.edit.undo": "Undo",
  "shortcut.edit.redo": "Redo",
  "shortcut.edit.cut": "Cut the selection",
  "shortcut.edit.copy": "Copy the selection",
  "shortcut.edit.paste": "Paste",
  "shortcut.edit.duplicate": "Duplicate the selection",
  "shortcut.edit.selectAll": "Select all",
  "shortcut.edit.delete": "Delete the selection",
  "shortcut.edit.escape":
    "Cancel a gesture, then stop the tool, then clear the selection (one per press)",
  "shortcut.edit.enter":
    "Open the editor of the selected part, finish a route, or place a paste",
  "shortcut.edit.move": "Move the selection by 1 grid unit",
  "shortcut.edit.moveTen": "Move the selection by 10 grid units",
  "shortcut.transform.rotate": "Turn the selection a quarter clockwise",
  "shortcut.transform.half": "Turn the selection a half turn",
  "shortcut.transform.mirror": "Mirror the selection",
  "shortcut.find.open": "Search the drawing",
  "shortcut.search.next": "Next search result",
  "shortcut.search.previous": "Previous search result",
  "shortcut.search.choose":
    "Select the chosen result and center the view on it",
  "shortcut.search.close": "Close the search field",
  "shortcut.parts.drawer": "Open the parts drawer and search it",
  "shortcut.wiring.vertical": "Route the vertical leg first",
  "shortcut.view.pan": "Pan the view",
  "shortcut.help.shortcuts": "Show the keyboard shortcuts",
  "shortcut.dialog.close": "Close a dialog",
  "shortcut.dialog.focus": "Move between the controls of a dialog",
};

/** Looks up a localization key, falling back to the key itself. */
export function message(key: string): string {
  return MESSAGE_CATALOGUE[key] ?? key;
}

/** A message with `{name}` placeholders filled from `values`. */
export function formatMessage(
  key: string,
  values: Readonly<Record<string, string | number>>,
): string {
  return message(key).replace(/\{(\w+)\}/g, (placeholder, name: string) =>
    name in values ? String(values[name]) : placeholder,
  );
}

export function describeDiagnostic(diagnostic: Diagnostic): string {
  return message(diagnostic.localizationKey);
}

export function describeInvalidDraft(
  reason: Extract<DraftEvaluation, { state: "invalid" }>["reason"],
  unitSymbol: string,
  range?: string | null,
): string {
  switch (reason) {
    case "empty":
      return "Enter a value.";
    case "format":
      return `Enter a number, optionally with a prefix and ${unitSymbol}, for example 4.7k.`;
    case "not-finite":
      return "That number is too large.";
    case "domain":
      return "That value is outside the allowed range.";
    case "range":
      return range
        ? `That value is outside the range the circuit model allows: ${range}.`
        : "That value is outside the allowed range.";
  }
}
