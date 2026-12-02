# Stage 10 solver notes

The [equipment contract](../contracts/stage-10-three-phase-equipment.md)
defines the models and observable results. These notes describe the proposed
numerical treatment for review under #172.

The grouped-pole framework resolves ordered terminal pairs and uses
one latch for topology, conductance stamps and result slots. The Stage 6
contactor exercises the same path with its two auxiliary poles. Its
published catalog entry retains the legacy shape. Group metadata is
optional in the generated catalog DTO and is populated by Stage 10
device entries as they are added.

The three-pole contactor carries its detector with the coil state
through advancing and same-time solves. The breaker keeps its operator
position and trip latch in the committed run. An accepted breaker
operation settles at the newest public time and replaces that trace
sample. Recomputing the newest interval after another edit reapplies
the latest breaker settings at the endpoint.

The thermal overload keeps all three sensing paths conductive and switches
both auxiliary contacts from a single latch. It updates the detector from
the maximum phase current at each interval endpoint and advances the dose
once per internal step. Trip settling and reset leave detector and dose
unchanged. The published fuse-style record reports the latch and last
transition time. An eligible reset settles the auxiliary contacts at the
current time and replaces the newest trace sample.

For each coupled winding block write v = Ri + dλ/dt with λ = Li.
In MNA, the winding currents add KCL terms at their ordered pins. For
trapezoidal integration the winding residual is
λ₁ − λ₀ − h·[(v₁ − Ri₁) + (v₀ − Ri₀)]/2. Backward Euler uses
λ₁ − λ₀ − h·(v₁ − Ri₁). The transformer uses a 2×2 inductance
block per bank. A magnetically coupled bank keeps both winding equations
in the solve even when the primary and secondary have separate electrical
references. Reference fixing depends on galvanic connectivity.

The transformer and R–L loads seed their winding currents during the
operating-point solve. A zero-inductance load branch remains algebraic.
Transient solves use a coupled inductance block for each transformer
bank and scalar companion equations for the dynamic load branches.
Same-time updates hold the stored currents fixed. If opening a path
would leave those currents without a return, the candidate is refused.
The rate estimator includes the coupled blocks and their driving
resistance after eliminating the algebraic network.

For the motor use the same endpoint residual on each derivative in §4 of
the contract. In the stator KCL rows transform the three computed current
coordinates back to the six terminals. At the right endpoint the
Jacobian includes both derivatives of p·ωm·J90(λr), the flux derivatives
of torque, and shaft damping. Check voltage/current, flux and shaft
residuals in their respective units using the Stage 7 scale-aware
convergence rules. A same-time re-solve holds the integrated states
fixed. Event candidates share the existing rollback boundary with those
states.

The induction motor uses six transient unknowns for stator αβ0 flux,
rotor αβ flux, and speed. The winding KCL rows use the linear flux-to-current
map. Newton evaluates the rotor rotation and shaft torque as bilinear
residual terms at the same endpoint as the electrical solution. The
same-time solve stamps the committed winding currents and keeps the flux
and speed fixed.

For coupled motor rows, the solver can refine a stalled Newton iterate
by solving the tangent system against the physical residual. It checks
the refined solution against the same update and residual tolerances.

The rate estimate encloses the motor Jacobian over the declared state
limits. Ideal voltage constraints can fix the winding differences. For a
static linear feeding network, the solver also bounds the winding-voltage
feedback using the driving resistance after algebraic elimination. When
a joint enclosure is unavailable, including mixed dynamic or switching
networks without ideal winding constraints, the existing 64-substep
fallback reports the accuracy warning.

Include all coupled winding modes and the attached-network contribution
in the Stage 3 estimate. For a transformer winding matrix L with minimum
eigenvalue λmin > 0 and resistive driving matrix R, ‖R‖₂/λmin bounds its
electrical decay rates.

For each Stage 10 coupled solve block build a conservative interval
enclosure of the finite dynamic Jacobian after algebraic elimination.
Include the network's linear dynamic rows and all motor flux and shaft
rows. Normalize each state coordinate by a positive scale before taking
row sums. A diagonal change of coordinates preserves eigenvalues, and the
largest sum of entrywise absolute upper bounds in any row bounds the
magnitude of every finite mode. Take the maximum with the existing
circuit and source estimates. Compute from candidate parameters at
compile and after live parameter changes.

**The motor's own rows (issue #411).** The Jacobian of a motor is linear
in its state, so each entry is largest in absolute value at the state
limits. The smallest largest-row-sum over all positive diagonal scalings
of the entrywise absolute Jacobian |J| is its Perron root, and for every
positive vector x the Collatz–Wielandt quotient max_i (|J|x)_i / x_i is
an upper bound of it. The Engine iterates x from the ones vector
(200 iterations, a floor of 1e-12 keeps every coordinate positive) and
uses the smallest quotient seen: a valid bound at every iterate, and
never larger than the row sum for any fixed scaling.

The state limits come from the drawing. With ω_min and ω_max the lowest
and highest angular frequencies of the AC supplies (AC source,
three-phase sources, frequency converter) and V the highest peak
voltage between two conductors they produce (a converter's output is
taken as a phase voltage, so ×√3), a motor of p pole pairs uses the
speed limit 1.5·ω_max/p (1.5 times the synchronous speed) and the flux
limit 2·√3·V/ω_min (twice the steady flux at the highest voltage and
lowest frequency, for the offset of a switching transient, times √3, the
largest row sum of the power-invariant Clarke transform), each never
beyond the model's own limits of ±3000 rad/s and ±100 V·s. A drawing
with no AC supply uses the model's limits. Before issue #411 the bound
always used the model's limits with a fixed scaling and came to about
130 000 rad/s for the default motor, which forced 64 substeps and the
StepAccuracyLimited warning on every motor circuit; the default motor on
a 230/400 V 50 Hz supply now bounds at about 1 200 to 2 800 rad/s
(8 to 16 substeps).

**The network seen by the windings.** The driving resistance of the
network is computed with the winding terminals that only windings
join (the internal star point of a three-terminal motor, an external
star node) given references of their own, as for transformer windings,
and is zero when every winding terminal is tied to an ideal source or a
reference. A frequency converter is taken as enabled (its outputs joined),
the configuration a run reaches once its DC input is up, so a motor fed by
a converter and one fed by the equivalent star source get the same bound. Switching devices (separately drawn coils and the contacts they drive,
relays, contactors, time relays, fuses, breakers, residual-current
devices, thermal overloads and selector switches) are part of the
network with their closed resistances; the inductance of every coil
enters the existing coil estimate R/L. A network that also holds
capacitors, inductors, DC motors, transformer windings or semiconductors
still falls back to the cap. The finite open resistance of a linked
contact (100 kohm) and an open switch or button are not resolved: a
branch that conducts only through them is an overdamped mode of
negligible energy, which the backward-Euler step after every contact
change damps; resolving it would need more than 64 substeps on every
motor circuit. A configuration that cannot produce a finite enclosure
uses 64 substeps and reports StepAccuracyLimited. A valid enclosure that
exceeds the Stage 3 accuracy threshold follows the same existing cap and
warning. Reference fixtures verify convergence and accuracy for their
actual motions and report any conservative accuracy warning.

For the first-order coil and overload detectors with held squared-current
input u, use x₁ = x₀ + (u − x₀)·(1 − exp(−h/τ)).
Use a stable exponential difference near zero. The detector and dose
are advanced once after the pre-transition electrical solve. Same-time
resolves and operator resets do not advance either. The overload's
piecewise dose integration uses the detector at the right endpoint.

Reference fixtures use analytical DC, balanced phasors and independent
transient integration. SPICE behavioral sources implement the model
equations for comparisons, and coupled inductors cross-check transformer
mutual terms. Keep those implementations independent of the Rust stamps.
The [reference fixture guide](stage-10-references.md) lists the cases and
regeneration commands.
