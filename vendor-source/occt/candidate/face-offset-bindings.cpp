#include <emscripten/bind.h>
#include <BRepOffset_MakeOffset.hxx>
#include <TopoDS_Face.hxx>
#include <TopTools_ListOfShape.hxx>

EMSCRIPTEN_BINDINGS(datumleaf_face_offset) {
  using namespace emscripten;
  class_<BRepOffset_MakeOffset>("BRepOffset_MakeOffset")
    .constructor<>()
    .function("Initialize", &BRepOffset_MakeOffset::Initialize, allow_raw_pointers())
    .function("SetOffsetOnFace", &BRepOffset_MakeOffset::SetOffsetOnFace, allow_raw_pointers())
    .function("MakeOffsetShape", &BRepOffset_MakeOffset::MakeOffsetShape, allow_raw_pointers())
    .function("IsDone", &BRepOffset_MakeOffset::IsDone, allow_raw_pointers())
    .function("Shape", &BRepOffset_MakeOffset::Shape, allow_raw_pointers())
    .function("Error", &BRepOffset_MakeOffset::Error, allow_raw_pointers())
    .function("Modified", &BRepOffset_MakeOffset::Modified, allow_raw_pointers())
    .function("Generated", &BRepOffset_MakeOffset::Generated, allow_raw_pointers())
    .function("IsDeleted", &BRepOffset_MakeOffset::IsDeleted, allow_raw_pointers());
}
