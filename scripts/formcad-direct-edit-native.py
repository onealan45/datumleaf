from pathlib import Path
from hashlib import sha256
import sys, json, math, cadquery as cq, OCP
from OCP.BRepAdaptor import BRepAdaptor_Surface
from OCP.GeomAbs import GeomAbs_Cylinder
shape = cq.importers.importStep(sys.argv[1]).val()
assert shape.isValid() and len(shape.Solids()) == 1
bounds = shape.BoundingBox()
actual = [bounds.xmin,bounds.ymin,bounds.zmin,bounds.xmax,bounds.ymax,bounds.zmax]
expected = [-50,-30,0,55,30,8]
for a, e in zip(actual,expected,strict=True): assert abs(a-e) < 2e-5, (a,e)
volume = 105*60*8 - math.pi*(3*3**2 + 4**2)*8 - 20*6*8
assert abs(shape.Volume()-volume) < 2e-5
cylinders = []
for face in shape.Faces():
    surface = BRepAdaptor_Surface(face.wrapped, True)
    if surface.GetType() != GeomAbs_Cylinder: continue
    cylinder = surface.Cylinder(); point = cylinder.Axis().Location(); direction = cylinder.Axis().Direction()
    cylinders.append({'radius':cylinder.Radius(),'axis':[point.X(),point.Y(),point.Z()],'direction':[direction.X(),direction.Y(),direction.Z()]})
assert len(cylinders) == 4
for x,y,r in [(-40,-20,3),(-40,20,3),(40,-20,3),(40,20,4)]:
    found = [c for c in cylinders if abs(c['axis'][0]-x)<2e-5 and abs(c['axis'][1]-y)<2e-5]
    assert len(found)==1 and abs(found[0]['radius']-r)<2e-5 and abs(abs(found[0]['direction'][2])-1)<2e-5
print(json.dumps({'ok':True,
    'stepSha256': sha256(Path(sys.argv[1]).read_bytes()).hexdigest(),
    'verifierSha256': sha256(Path(__file__).read_bytes()).hexdigest(),
    'cadquery':cq.__version__,'nativeOCP':OCP.__version__,'validSingleSolid':True,'volumeMm3':shape.Volume(),'expectedVolumeMm3':volume,'boundsMm':[actual[:3],actual[3:]],'cylinders':cylinders}))
