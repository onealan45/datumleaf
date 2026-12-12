# Exact spherical measurement fixture

`measurement-sphere.brep` is one native OCCT sphere of radius 12.3456789 mm,
centered at the origin. It contains analytic B-rep geometry and no mesh
approximation. It was generated with the local OCP binding:

```python
from OCP.BRepPrimAPI import BRepPrimAPI_MakeSphere
from OCP.BRepTools import BRepTools
from io import BytesIO
from pathlib import Path

shape = BRepPrimAPI_MakeSphere(12.3456789).Shape()
data = BytesIO()
BRepTools.Write_s(shape, data)
Path('measurement-sphere.brep').write_bytes(data.getvalue())
```

`scripts/formcad-spherical-measurement.mjs` imports the file through the
production BREP importer, checks analytic volume, and measures radius and
diameter from the current persistent face. It also verifies forged saved
signature values are ignored, a fresh worker can reopen the saved project,
and a translated assembly occurrence keeps the same scalar measurements.
The report records the fixture, driver and kernel source hashes.
