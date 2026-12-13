# Configurations inside assemblies

The active configuration of a part definition applies wherever that definition
is used: exact assembly geometry, datum and path mates, external sketch sources,
BOM rows, and assembly drawing identities.

Parameter evaluation follows this order:

1. The part's authored parameter defaults.
2. Parameter overrides in its active configuration.
3. Overrides on the particular component occurrence.

Feature suppression comes from the active configuration. The authored defaults
and feature flags remain in the saved document; switching configurations does
not overwrite them. Evaluation copies only the affected part fields and shares
the remaining project data. Ordinary unconfigured components retain the shared
document path.

Datum and path reference caches distinguish occurrence parameter variants.
Two screws sharing one definition can therefore resolve different head-seating
planes without reusing the first occurrence's cached datum. Nested references
use the terminal occurrence's overrides before applying its assembly placement.

For a catalog part, the original catalog PN follows the effective dimensional
row. A selected M6×12 screw therefore reports `ISO4017-M6x12` in part mode,
assembly BOM, and drawing BOM. Explicit catalog occurrence variants continue to
use their matching catalog PN. A custom definition PN authored by the user is
preserved when no explicit occurrence configuration replaces it. Different IDs
still remain distinct BOM definitions, including when their custom PNs collide.

External hole projections evaluate their source sketch using that source's
active configuration and occurrence values. A configuration that suppresses the
referenced source Cut is rejected before it can replace the saved project.

## Reproduce the regression

```sh
node scripts/formcad-configured-assembly-test.mjs reports/configured-assembly/kernel.json
```

The test uses the normal production worker and checks exact analytic screw
volumes, bounds, head-plane mate placement, catalog PNs, drawing BOM equality,
configuration switching, and a fresh-worker file reopen. One shared definition
uses active M6×12 while another occurrence explicitly selects M8×16. Switching
the definition to M6×20 must preserve the M8 occurrence's dimensions and move
its mating datum correctly. A separate ordinary part checks configuration-based
feature suppression. A linked-bracket case checks source configuration changes
and rejects suppression of the referenced source holes before mutation.

The original G7 discovery was concrete: a part selected as M6×12 produced the
M5×10 default geometry and PN when inserted into an assembly. That happened
because part-root evaluation applied configurations while assembly evaluation
and BOM identity only read occurrence overrides. The shared effective-definition
helpers now give those consumers the same precedence rules.
