import assert from 'node:assert/strict'
import test from 'node:test'
import { solveSketch, constraintSketchToLoops } from '../src/static/studio-sketch-solver.js'
import { constrainedLineChain } from '../src/static/studio-sketch-infer.js'
import { assertDrillPoint, drillPointHeight } from '../src/static/studio-drill-point.js'

test('blind hole tip uses the included angle and preserves the straight depth', () => {
  const point = {mode:'angle',value:60}
  const blind = {type:'cut',h:10,through:false,sketch:{shapes:[{kind:'circle',r:3}]},extensions:{drillPoint:point}}
  assertDrillPoint(blind)
  assert.ok(Math.abs(drillPointHeight(3,point)-3*Math.sqrt(3))<1e-10)
  assert.ok(Math.abs(drillPointHeight(3,{mode:'angle',value:120})-Math.sqrt(3))<1e-10)
  assert.equal(drillPointHeight(3,{mode:'depth',value:2.5}),2.5)
  assert.equal(blind.h,10)
  for(const value of [-1,0,180,NaN]) assert.throws(()=>drillPointHeight(3,{mode:'angle',value}))
  for(const patch of [{through:true},{type:'extrude'},{pattern:{kind:'linear'}},{sketch:{shapes:[{kind:'rect'}]}}]) {
    assert.throws(()=>assertDrillPoint({...blind,...patch}))
  }
  assertDrillPoint({...blind,extensions:{},through:true})
})

const point = (id, at) => ({ id, kind:'point', at, fixed:true })
const ellipse = (id, x, y, a, b, angle = 0) => [
  point(id+'c',[x,y]), point(id+'a',[x+a*Math.cos(angle),y+a*Math.sin(angle)]),
  point(id+'b',[x-b*Math.sin(angle),y+b*Math.cos(angle)]),
  { id, kind:'ellipse', center:id+'c', a:id+'a', b:id+'b' },
]

test('ellipse tangency respects contact, separation, orientation and containment', () => {
  const tangent = (a,b) => solveSketch({entities:[...a,...b],constraints:[{id:'tan',kind:'tangent',a:'A',b:'B'}]})
  const a = ellipse('A',0,0,8,4)
  assert.equal(tangent(a,ellipse('B',11,0,3,2)).status,'ok')
  assert.equal(tangent(a,ellipse('B',11.1,0,3,2)).status,'inconsistent')
  assert.equal(tangent(a,ellipse('B',6,0,2,1)).status,'ok')
  const angle = Math.PI/5
  const dx = 11*Math.cos(angle), dy = 11*Math.sin(angle)
  assert.equal(tangent(ellipse('A',0,0,8,4,angle),ellipse('B',dx,dy,3,2,angle)).status,'ok')
  const moving = ellipse('B',12,0,3,2)
  moving[1].fixed = false
  const solved = tangent(a,moving)
  assert.equal(solved.status,'ok')
  assert.ok(Math.abs(solved.entities.find(e=>e.id==='Ba').at[0]-16)<1e-6)
})

test('line constraints may be previewed or disabled without mutating source', () => {
  const sketch = {entities:[],constraints:[]}
  const options = {sketch,points:[[0,0],[20,1]],closed:false}
  const auto = constrainedLineChain(options)
  const manual = constrainedLineChain({...options,autoConstraints:false})
  assert.deepEqual(auto.entities[1].at,[20,0])
  assert.equal(auto.constraints[0].kind,'horizontal')
  assert.deepEqual(manual.entities[1].at,[20,1])
  assert.equal(manual.constraints.length,0)
  assert.equal(solveSketch(manual).dof,4)
  assert.deepEqual(sketch,{entities:[],constraints:[]})
})

test('mixed arc, line and spline retain exact segments with open or overlapping spans located', () => {
  const entities = [
    ...[[0,0],[12,0],[12,5],[12,10],[6,13],[0,10]].map((p,i)=>point('p'+i,p)),
    {id:'lower',kind:'line',a:'p0',b:'p1'},
    {id:'right',kind:'arc',a:'p1',b:'p3',center:'p2'},
    {id:'upper',kind:'spline',through:['p3','p4','p5']},
    {id:'left',kind:'line',a:'p5',b:'p0'},
  ]
  const loops = values => constraintSketchToLoops({entities:values,constraints:[]})
  assert.deepEqual(loops(entities).loops[0].segments.map(s=>s.kind),['line','arc','spline','line'])
  assert.deepEqual(loops(entities.slice(0,-1)).diagnostics[0].locations,[[0,0],[0,10]])
  const extra = [point('x',[8,0]),point('y',[2,0]),{id:'extra',kind:'line',a:'x',b:'y'}]
  assert.deepEqual(loops([...entities,...extra]).diagnostics[0].locations,[[2,0],[8,0]])
})
