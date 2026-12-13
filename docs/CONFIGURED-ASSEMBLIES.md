# Configurations inside assemblies

The active configuration of a part definition applies wherever that definition
is used. It controls exact geometry, datum and path mates, external sketch
sources, BOM rows, and assembly drawing identities.

## Parameter precedence

Later entries override earlier ones.

1. The part's authored parameter defaults.
2. Parameter overrides in its active configuration.
3. Overrides on the particular component occurrence.

Feature suppression comes from the active configuration. The authored defaults
and feature flags stay in the saved document when you switch configurations.

Datum and path reference caches distinguish occurrence parameter variants.
Two screws sharing one definition can therefore resolve different head-seating
planes without reusing the first occurrence's cached datum. Nested references
use the terminal occurrence's overrides before applying its assembly placement.

## Part numbers

The effective dimensions determine a catalog part's PN. For example, an M6×12
screw reports `ISO4017-M6x12` in the part, assembly BOM, and drawing BOM.
An explicit occurrence variant uses its matching catalog PN. A custom PN
persists unless an occurrence configuration replaces it. The BOM keeps
separate rows for distinct definition IDs even when their PNs match.

## External holes

External hole projections evaluate their source sketch using that source's
active configuration and occurrence values. A configuration that suppresses the
referenced source Cut is rejected before it can replace the saved project.

## Verification

```sh
node scripts/formcad-configured-assembly-test.mjs reports/configured-assembly/kernel.json
```

The test switches a shared screw definition from M6×12 to M6×20 while one
occurrence keeps its M8×16 override. It checks volumes, bounds, mating datums,
part numbers, drawing BOM rows, and reopening the saved file in a fresh worker.
It also checks feature suppression and rejects configurations that suppress
linked source holes.
