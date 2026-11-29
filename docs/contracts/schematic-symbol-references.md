# Schematic symbol references

The notation preference selects IEC 60617:2025-06 or GOST ESKD for the canvas,
parts drawer and drawing exports. IEC is the default. Both drawings use the
same grid terminal coordinates, ordered pin names and operating targets.
Symbols composed from several entries retain the visible terminal pairs of the
Engine device. The catalog has no generator device. Existing parts may share the same geometry
where the two conventions use the same form.

IEC references are entries in the approved 3 June 2025 database snapshot.
Multiple entries indicate composition or a qualifier. Rows marked as
adaptations preserve the schematic model and its existing terminals by using
standard elements in a project-specific arrangement.

| Catalog part | IEC reference | GOST ESKD reference |
| --- | --- | --- |
| Resistor | S00555 | 2.728-74, Table 1, item 1a |
| DC voltage source | S00206 and S01401 (ideal source); S01342 (battery representation) | 2.742-68, Table item 2 (battery representation) |
| AC voltage source | S00206 and S01403 | 2.737-68, Table 2 item 10 and 2.721-74, Table 6г (adapted source) |
| Three-phase star source | S00206 and S00809 | 2.737-68, Table 2 item 10 and 2.721-74, Tables 6г and 6д (adapted source block) |
| Three-phase delta source | S00206 and S00806 | 2.737-68, Table 2 item 10 and 2.721-74, Tables 6г and 6д (adapted source block) |
| AC voltmeter | S00913 and S01403 | 2.729-68, Table item 1 with V; 2.721-74, Table 6г |
| AC ammeter | S00910, A and S01403 | 2.729-68, Table item 1 with A; 2.721-74, Table 6г |
| Wattmeter | S00910, W | 2.729-68, Table item 1 with W |
| Capacitor | S00567 | 2.728-74, Table 4 |
| Inductor | S00583 | 2.723-68, winding |
| SPDT relay | S00305 and S00230 | 2.756-76, Table 1 item 1, and 2.755-87 §1.3 item 3 |
| Limit switch | S00259 | 2.755-87, Table 2 item 13 |
| Emergency stop | S00258 | 2.755-87 §1.3 and Table 3 item 3 (adapted actuator/contact) |
| Selector switch | S00256 and S00231 | 2.755-87 §1.3 item 4 |
| Key switch | S00179 and S00227 | 2.755-87 §1.3 item 1 and a key actuator (adapted) |
| Lamp | S00965 | 2.732-68, Table 2 item 1 |
| Indicator | S00965 | 2.732-68, Table 2 item 1 |
| Solenoid | S00305 | 2.756-76, electromagnetic operating device |
| Valve | S00305 and S00415 (adapted valve actuator) | 2.756-76, Table 1 item 1 and 2.781-96, electrically operated valve (adapted) |
| Buzzer | S00973 | 2.741-68, Table item 4, first form |
| Frequency converter | S01904 with DC input qualifier S01401 (adapted inverter) | 2.737-68, Table 2 item 17 |
| LED | S01919 | 2.730-73, semiconductor and optical emission qualifiers |
| Zener diode | S00646 | 2.730-73, Table 5 |
| N-channel MOSFET | S00676 | 2.730-73, insulated gate transistor |
| Operational amplifier | S01782 | 2.759-82, Table 4 |
| On-delay relay | S00312 and S00230 | 2.756-76, Table 1 item 1 and 2.755-87, Table 2 items 15 and 16 (timed contacts) |
| Off-delay relay | S00311 and S00230 | 2.756-76, Table 1 item 1 and 2.755-87, Table 2 items 15 and 16 (timed contacts) |
| Fuse | S00362 | 2.727-68, Table 2, item 2 |
| Permanent-magnet DC motor | S00819 with M and S01401 | 2.722-68, Table 2, item 18 |
| Voltmeter | S00913 | 2.729-68, Table item 1 with V |
| Ammeter | S00910, A | 2.729-68, Table item 1 with A |
| Latching SPST switch | S00227 and S00253 | 2.755-87, Table 2 item 6.1 |
| Normally open push button | S00227 and S00254 | 2.755-87 §1.3 item 1 and push actuator |
| Normally closed push button | S00229 and S00254 | 2.755-87 §1.3 item 2 and push actuator |
| Contactor | S00305, S00284 and S00286 | 2.756-76 coil and 2.755-87 make/break contacts |
| Diode | S00641 | 2.730-73, Table 5 |
| NPN transistor | S00663 structure and S00664 outward emitter arrow (unenclosed adaptation) | 2.730-73, bipolar transistor examples |
| PNP transistor | S00663 | 2.730-73, bipolar transistor examples |
| Three-pole contactor | S00305 and three S00284 contacts | 2.756-76 coil and 2.755-87 ganged make contacts |
| Three-pole breaker | Three ganged S00287 contacts | 2.755-87, circuit breaker contacts |
| Three-pole overload relay | S00325 and S00227/S00229 (series sensing elements and two auxiliary contacts) | 2.721-74, Table 6 (bimetal) and 2.755-87, Table 3 item 9 note (adapted three-pole assembly) |
| Three-phase induction motor | S00836 and S00799 (six-terminal adaptation) | 2.722-68, Table 2, item 2, Form II |
| Three-phase transformer | Three S00843 banks | 2.723-68, transformer windings |
| Three-phase star load | S00555 in S00809 topology | 2.728-74, Table 1 and 2.721-74, Table 6д |
| Three-phase delta load | S00555 in S00806 topology | 2.728-74, Table 1 and 2.721-74, Table 6д |
| Earth electrode | S00200 and S00555 | 2.721-74, Table 6б and 2.728-74, Table 1 |
| Exposed part | S00063 envelope and connecting lead (adapted touch-voltage target) | 2.721-74, Table 6б item 4 (adapted touch-voltage target) |
| Two-pole RCD | Two S00287 contacts and S00331 differential-current qualifier (adapted protective device) | 2.755-87, Table 2 item 10 and 2.723-68, current transformer (adapted summation group) |
| Four-pole RCD | Four S00287 contacts and S00331 differential-current qualifier (adapted protective device) | 2.755-87, Table 2 item 10 and 2.723-68, current transformer (adapted summation group) |
