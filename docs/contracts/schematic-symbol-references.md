# Schematic symbol references

The notation preference selects IEC 60617:2025-06 or GOST ESKD for the canvas,
parts drawer and drawing exports. IEC is the default. Both drawings use the
same grid terminal coordinates, ordered pin names and operating targets.
Symbols composed from several entries retain the visible terminal pairs of the
Engine device. The catalog has no generator device.

The selection is a local application preference. Projects and assignments
store the circuit and their existing grading data. Teachers cannot prescribe a
notation in an assignment. Students may switch notation without changing
assignment restrictions, grading, or simulation results.

IEC references are entries in the approved 3 June 2025 database snapshot.
Multiple entries indicate composition or a qualifier. Rows marked as
adaptations preserve the schematic model and its existing terminals by using
standard elements in a project-specific arrangement. The GOST rendering
column names parts with distinct geometry and explains where the renderer
shares geometry between the sets. The geometry is defined in project source
code. The repository distributes no PDF pages or graphic files from the
standards databases.

Symbols may carry **text** (a terminal name or number, a letter): a `text` primitive with a
string, a position and a height in grid units. Its position turns with the part but the text
stays upright, as the standards require; it scales with the drawing on the canvas, in the parts
preview and in the exports; it is part of the picture only and never names a connection or the
body a wire goes around.

| Catalog part | IEC reference | GOST ESKD reference | GOST rendering |
| --- | --- | --- | --- |
| Resistor | S00555 | 2.728-74, Table 1, item 1a | Shared rectangular resistor |
| DC voltage source | S00206 and S01401 (ideal source); S01342 (battery representation) | 2.742-68, Table item 2 (battery representation) | Shared unequal battery plates |
| AC voltage source | S00206 and S01403 | 2.737-68, Table 2 item 10 and 2.721-74, Table 6г (adapted source) | Shared sine qualifier and teaching source outline |
| Three-phase star source | S00206 and S00809 | 2.737-68, Table 2 item 10 and 2.721-74, Tables 6г and 6д (adapted source block) | Shared source block with star qualifier |
| Three-phase delta source | S00206 and S00806 | 2.737-68, Table 2 item 10 and 2.721-74, Tables 6г and 6д (adapted source block) | Shared source block with delta qualifier |
| AC voltmeter | S00913 and S01403 | 2.729-68, Table item 1 with V; 2.721-74, Table 6г | Shared V instrument with AC qualifier |
| AC ammeter | S00910, A and S01403 | 2.729-68, Table item 1 with A; 2.721-74, Table 6г | Shared A instrument with AC qualifier |
| Wattmeter | S00910, W | 2.729-68, Table item 1 with W | Shared W instrument with two teaching-model terminal pairs |
| Capacitor | S00567 | 2.728-74, Table 4 | Shared parallel plates |
| Inductor | S00583 | 2.723-68, winding | Shared winding arcs |
| SPDT relay | S00305 and S00230 | 2.756-76, Table 1 item 1, and 2.755-87 §1.3 item 3 | Distinct coil and changeover geometry |
| Limit switch | S00259 | 2.755-87, Table 2 item 13 | Shared actuated-contact teaching layout |
| Emergency stop | S00258 | 2.755-87 §1.3 and Table 3 item 3 (adapted actuator/contact) | Shared mushroom actuator and break contact adaptation |
| Selector switch | S00256 and S00231 | 2.755-87 §1.3 item 4 | Shared center-off contact layout |
| Key switch | S00179 and S00227 | 2.755-87 §1.3 item 1 and a key actuator (adapted) | Shared key actuator and make contact adaptation |
| Lamp | S00965 | 2.732-68, Table 2 item 1 | Shared lamp circle and cross |
| Indicator | S00965 | 2.732-68, Table 2 item 1 | Shared signal-lamp circle and cross |
| Solenoid | S00305 | 2.756-76, electromagnetic operating device | Shared coil with plunger indication |
| Valve | S00305 and S00415 (adapted valve actuator) | 2.756-76, Table 1 item 1 and 2.781-96, electrically operated valve (adapted) | Shared coil and valve-body adaptation |
| Buzzer | S00973 | 2.741-68, Table item 4, first form | Shared first-form buzzer |
| Frequency converter | S01904 with DC input qualifier S01401 (adapted inverter) | 2.737-68, Table 2 item 17 | Shared inverter block with DC and AC qualifiers |
| LED | S01919 | 2.730-73, semiconductor and optical emission qualifiers | Shared diode and emission arrows |
| Zener diode | S00646 | 2.730-73, Table 5 | Shared breakdown-diode cathode mark |
| N-channel MOSFET | S00676 | 2.730-73, insulated gate transistor | Shared insulated gate and N-channel geometry |
| Operational amplifier | S01782 | 2.759-82, Table 4 | Shared amplifier and input polarity marks |
| On-delay relay | S00312 and S00230 | 2.756-76, Table 1 item 1 and 2.755-87, Table 2 items 15 and 16 (timed contacts) | Shared coil and delayed-contact teaching layout |
| Off-delay relay | S00311 and S00230 | 2.756-76, Table 1 item 1 and 2.755-87, Table 2 items 15 and 16 (timed contacts) | Shared coil and delayed-contact teaching layout |
| Fuse | S00362 | 2.727-68, Table 2, item 2 | Shared rectangular fuse with through conductor |
| Permanent-magnet DC motor | S00819 with M and S01401 | 2.722-68, Table 2, item 18 | Distinct permanent-magnet qualifier |
| Voltmeter | S00913 | 2.729-68, Table item 1 with V | Shared V instrument |
| Ammeter | S00910, A | 2.729-68, Table item 1 with A | Shared A instrument |
| Latching SPST switch | S00227 and S00253 | 2.755-87, Table 2 item 6.1 | Distinct make contact and return qualifier |
| Normally open push button | S00227 and S00254 | 2.755-87 §1.3 item 1 and push actuator | Distinct make contact and push actuator |
| Normally closed push button | S00229 and S00254 | 2.755-87 §1.3 item 2 and push actuator | Distinct break contact and push actuator |
| Contactor | S00305, S00284 and S00286 | 2.756-76 coil and 2.755-87 make/break contacts | Shared coil and mechanically linked contacts |
| Diode | S00641 | 2.730-73, Table 5 | Shared junction diode |
| NPN transistor | S00663 structure and S00664 outward emitter arrow (unenclosed adaptation) | 2.730-73, bipolar transistor examples | Shared outward emitter arrow |
| PNP transistor | S00663 | 2.730-73, bipolar transistor examples | Shared inward emitter arrow |
| Three-pole contactor | S00305 and three S00284 contacts | 2.756-76 coil and 2.755-87 ganged make contacts | Shared ganged contactor contacts and coil |
| Three-pole breaker | Three ganged S00287 contacts | 2.755-87, circuit breaker contacts | Shared ganged breaker contacts |
| Three-pole overload relay | S00325 and S00227/S00229 (series sensing elements and two auxiliary contacts) | 2.721-74, Table 6 (bimetal) and 2.755-87, Table 3 item 9 note (adapted three-pole assembly) | Shared heater and auxiliary-contact adaptation |
| Three-phase induction motor | S00836 and S00799 (six-terminal adaptation) | 2.722-68, Table 2, item 2, Form II | Distinct three-winding and rotor geometry |
| Three-phase induction motor (T1, T2, T3, PE) | S00836 (circle, M, 3~) with open terminal circles, original arrangement | 2.722-68, Table 2, item 2 (a drawing of its own follows) | Shares the IEC drawing in GOST mode until a GOST drawing is made; identical pin points |
| Three-phase transformer | Three S00843 banks | 2.723-68, transformer windings | Shared winding and magnetic-core geometry |
| Three-phase star load | S00555 in S00809 topology | 2.728-74, Table 1 and 2.721-74, Table 6д | Shared resistors in star topology |
| Three-phase delta load | S00555 in S00806 topology | 2.728-74, Table 1 and 2.721-74, Table 6д | Shared resistors in delta topology |
| Earth electrode | S00200 and S00555 | 2.721-74, Table 6б and 2.728-74, Table 1 | Shared earth symbol |
| Exposed part | S00063 envelope and connecting lead (adapted touch-voltage target) | 2.721-74, Table 6б item 4 (adapted touch-voltage target) | Distinct chassis-connection geometry |
| Two-pole RCD | Two S00287 contacts and S00331 differential-current qualifier (adapted protective device) | 2.755-87, Table 2 item 10 and 2.723-68, current transformer (adapted summation group) | Shared breaker contacts and summation group adaptation |
| Four-pole RCD | Four S00287 contacts and S00331 differential-current qualifier (adapted protective device) | 2.755-87, Table 2 item 10 and 2.723-68, current transformer (adapted summation group) | Shared breaker contacts and summation group adaptation |
