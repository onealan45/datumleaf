#include <emscripten/bind.h>
#include <STEPCAFControl_Reader.hxx>
#include <STEPControl_Reader.hxx>
#include <TDF_LabelSequence.hxx>
#include <TColStd_SequenceOfAsciiString.hxx>
#include <TDataStd_Name.hxx>
#include <TDocStd_Document.hxx>
#include <Message_ProgressRange.hxx>
#include <string>

static std::string datumleafLabelName(const TDF_Label& label) {
  Handle(TDataStd_Name) name;
  if (!label.FindAttribute(TDataStd_Name::GetID(), name)) return "";
  const TCollection_ExtendedString& value = name->Get();
  std::string result(value.LengthOfCString() + 1, '\0');
  Standard_PCharacter output = &result[0];
  result.resize(value.ToUTF8CString(output));
  return result;
}

EMSCRIPTEN_BINDINGS(datumleaf_stepcaf_reader) {
  using namespace emscripten;
  class_<TDF_LabelSequence>("TDF_LabelSequence")
    .constructor<>()
    .function("Length", optional_override([](const TDF_LabelSequence& sequence) {
      return sequence.Length();
    }))
    .function("Value", optional_override([](const TDF_LabelSequence& sequence, Standard_Integer index) {
      return TDF_Label(sequence.Value(index));
    }));
  class_<STEPCAFControl_Reader>("STEPCAFControl_Reader")
    .constructor<>()
    .function("ReadFile", optional_override([](STEPCAFControl_Reader& reader, const std::string& filename) {
      return reader.ReadFile(filename.c_str());
    }))
    .function("Transfer", select_overload<Standard_Boolean(Handle(TDocStd_Document)&, const Message_ProgressRange&)>(&STEPCAFControl_Reader::Transfer), allow_raw_pointers())
    .function("NbRootsForTransfer", &STEPCAFControl_Reader::NbRootsForTransfer, allow_raw_pointers())
    .function("SetNameMode", &STEPCAFControl_Reader::SetNameMode, allow_raw_pointers())
    .function("SetColorMode", &STEPCAFControl_Reader::SetColorMode, allow_raw_pointers())
    .function("SetLayerMode", &STEPCAFControl_Reader::SetLayerMode, allow_raw_pointers())
    .function("Reader", &STEPCAFControl_Reader::Reader, allow_raw_pointers())
    .function("ChangeReader", &STEPCAFControl_Reader::ChangeReader, allow_raw_pointers())
    .function("SetSystemLengthUnit", optional_override([](STEPCAFControl_Reader& reader, Standard_Real unit) {
      reader.ChangeReader().SetSystemLengthUnit(unit);
    }))
    .function("SystemLengthUnit", optional_override([](const STEPCAFControl_Reader& reader) {
      return reader.Reader().SystemLengthUnit();
    }))
    .function("SourceLengthUnits", optional_override([](STEPCAFControl_Reader& reader) {
      TColStd_SequenceOfAsciiString lengths, angles, solidAngles;
      reader.ChangeReader().FileUnits(lengths, angles, solidAngles);
      std::string result;
      for (Standard_Integer index = 1; index <= lengths.Length(); ++index) {
        if (index > 1) result += '\n';
        result += lengths.Value(index).ToCString();
      }
      return result;
    }));
  function("datumleafLabelName", &datumleafLabelName, allow_raw_pointers());
}
