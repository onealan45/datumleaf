# IGES, STEP XCAF and local face-offset core candidate

This recipe builds a separate candidate. It does not replace the application vendor files, enable an application command, or satisfy F15 by itself. A successful workflow proves only the concrete cases below. Application integration, project persistence, UI, failure handling, offline and regression verification are separate requirements.

## Build identity and scope

The builder is `donalffons/opencascade.js@sha256:3069f4c2e3ab62bb82d81843bad2c0f8552ee92373208f8f655ef9bf71c0524d`, Linux/amd64, Emscripten 3.1.14, OCCT 7.6.2 at `bb368e271e24f63078129283148ce83db6b9670a`. The parent [provenance record](../provenance.json) records the independently checked source/image identity. The operation compiles the extra binding code and relinks the image's existing OCCT objects; it does not recompile every OCCT source file.

`custom_build_iges.yml` contains the entire original Replicad selection, compiler flags and `additionalCppCode`. `candidate.py prepare` compares it with the original recipe and refuses any undocumented difference. Its only changes are the candidate output name, three additional generated symbols, and the selective face-offset binding block. The `.cpp` file and inline YAML block must match exactly.

| Binding | Candidate use | Verified OCCT 7.6.2 API |
| --- | --- | --- |
| `IGESControl_Reader` | `new IGESControl_Reader_1()`, `SetReadVisible(false)`, inherited `ReadFile`, `TransferRoots(progress)`, `OneShape()` | [Reader header](https://github.com/Open-Cascade-SAS/OCCT/blob/bb368e271e24f63078129283148ce83db6b9670a/src/IGESControl/IGESControl_Reader.hxx#L69-L98); inherited [XSControl reader](https://github.com/Open-Cascade-SAS/OCCT/blob/bb368e271e24f63078129283148ce83db6b9670a/src/XSControl/XSControl_Reader.hxx) |
| `IGESControl_Writer` | `new IGESControl_Writer_2('MM', 1)`; explicit B-rep mode; `AddShape(shape, progress)`, `ComputeModel()`, filename overload `Write_2(path, false)` | [Writer header](https://github.com/Open-Cascade-SAS/OCCT/blob/bb368e271e24f63078129283148ce83db6b9670a/src/IGESControl/IGESControl_Writer.hxx#L54-L116) |
| `BRepOffset_Error` | Native status enum for offset diagnostics | [Enum](https://github.com/Open-Cascade-SAS/OCCT/blob/bb368e271e24f63078129283148ce83db6b9670a/src/BRepOffset/BRepOffset_Error.hxx) |
| `BRepOffset_MakeOffset` (selective manual binding) | Default constructor; `Initialize`, `SetOffsetOnFace`, `MakeOffsetShape`, `IsDone`, `Shape`, `Error`, `Generated`, `Modified`, `IsDeleted` | [Exact signatures and history](https://github.com/Open-Cascade-SAS/OCCT/blob/bb368e271e24f63078129283148ce83db6b9670a/src/BRepOffset/BRepOffset_MakeOffset.hxx#L53-L141) |

The original recipe already supplies `XSControl_Reader`, `IFSelect_ReturnStatus`, `Message_ProgressRange`, `TopoDS_Shape`, `TopoDS_Face`, `TopTools_ListOfShape`, `BRepOffset_Mode`, `GeomAbs_JoinType` and `Interface_Static`. No extra controller binding is needed: both the [reader constructor](https://github.com/Open-Cascade-SAS/OCCT/blob/bb368e271e24f63078129283148ce83db6b9670a/src/IGESControl/IGESControl_Reader.cxx#L58-L64) and [writer unit constructor](https://github.com/Open-Cascade-SAS/OCCT/blob/bb368e271e24f63078129283148ce83db6b9670a/src/IGESControl/IGESControl_Writer.cxx#L65-L75) call `IGESControl_Controller::Init()` internally. Read status is compared with the actual `IFSelect_RetDone` enum, not a guessed number.

The fixed builder [excludes the whole `BRepOffset_MakeOffset` class](https://github.com/donalffons/opencascade.js/blob/b5ff9847200016dce0d92fe747fc38a945771dc5/src/filter/filterClasses.py) because `GetAnalyse` is declared but is not linked. Adding its name to the generated symbol list would fail. The builder's supported [additionalBindCode mechanism](https://github.com/donalffons/opencascade.js/blob/b5ff9847200016dce0d92fe747fc38a945771dc5/src/buildFromYaml.py) instead registers only the available methods. Its `allow_raw_pointers()` policy matches the existing [binding generator](https://github.com/donalffons/opencascade.js/blob/b5ff9847200016dce0d92fe747fc38a945771dc5/src/bindings.py); it does not expose `GetAnalyse` or modify the upstream image.

The manual constructor is `new oc.BRepOffset_MakeOffset()` without an overload suffix. `Initialize` requires all nine arguments; `MakeOffsetShape` requires an explicit `Message_ProgressRange`. History methods return the same bound `TopTools_ListOfShape` type used by existing builders. The generated `.d.ts` covers the generated symbols; the manual API is listed here and in the actual C++ binding block.

## Deterministic builder inputs

The first two candidate builds used the same image and YAML but produced different JS and WASM bytes: [run 48569664583](https://github.com/onealan45/datumleaf/actions/runs/48569664583) and [run 48575254299](https://github.com/onealan45/datumleaf/actions/runs/48575254299). Their generated declarations contain the same 836 class names in different orders. The original historical-vendor rebuild also remains a mismatch; this candidate does not change its expected hashes or success state.

The actual pinned image's [buildFromYaml.py](https://github.com/donalffons/opencascade.js/blob/b5ff9847200016dce0d92fe747fc38a945771dc5/src/buildFromYaml.py) collects binding objects, OCCT objects and declarations using unsorted `os.walk`, then passes that object order directly to `emcc`. [Common.py](https://github.com/donalffons/opencascade.js/blob/b5ff9847200016dce0d92fe747fc38a945771dc5/src/Common.py) similarly collects include paths in filesystem order. Pinning an image does not pin the order in which separate host filesystems enumerate directories.

`deterministic-build.py` verifies the two original source hashes before applying a small, fixed-output-hash patch inside each fresh container. It sorts recursion, filenames, include paths, declaration traversal and final link-object lists. It preserves the binding selection and compiler flags. It records every object's exact path, size and SHA-256, the complete link command, include paths, fixed environment and original/patched builder identities. It retains both source versions alongside the helper in the source archive. `test-deterministic-build.py` executes the actual pinned builder with forward and reversed filesystem enumeration: the original link command/declarations change, while the patched command, declarations and object manifest must remain identical. These tests also reject changed builder sources and absent or changed comparison outputs.

The build fixes `PYTHONHASHSEED=0`, `LC_ALL=C`, `TZ=UTC`, `EMCC_CORES=1`, `BINARYEN_CORES=1` and disables Python bytecode writes. `SOURCE_DATE_EPOCH=0` and normalized tar/gzip metadata are reproducibility settings; they do not represent a historical source or build date. Two fresh containers receive identical prepared inputs and no shared writable compiler cache. A new run succeeds only when their JS, WASM, declarations, linker manifests, patch identities and source archives match, and both binaries pass the actual WASM and native checks. The authoritative outcome is the run's `reproducibility.json`; the recipe alone is not evidence that a build passed.

Candidate preparation verifies the pinned upstream source/config/image identities independently of the currently installed application vendor. This keeps the recipe runnable after a new core is integrated. The separate original `verify-rebuild.py` retains its historical vendor hashes and comparison behavior.

## Correspondence with the application STEP route

The existing `readStepShapeWithPolicy` in `src/static/studio-kernel.worker.js` initializes the reader before snapshotting `Interface_Static`, forces millimetres and same-parameter repair, then restores the previous values in `finally`. The candidate follows that lifecycle and also restores IGES's `read.iges.onlyvisible`, which its reader changes during root selection. It writes temporary bytes to Emscripten FS, verifies status and transferred roots, returns exact B-rep, and deletes temporary files. It does not infer a feature tree or assembly hierarchy from exchange geometry.

An eventual application integration must preserve that policy lifecycle and transaction behavior. The candidate test operates directly on the candidate OCCT module; it is deliberately not recorded as a passing production worker or browser test.

## STEP XCAF reader additions

`stepcaf-bindings.cpp` adds a narrow reader and label sequence without registering unrelated attribute-handle or collection classes. `new oc.STEPCAFControl_Reader()` exposes `ReadFile`, `Transfer(documentHandle, progress)`, name/colour/layer flags, root count and the underlying reader accessors. `SetSystemLengthUnit` and `SystemLengthUnit` directly call the owned reader, so setting millimetre target units does not depend on JavaScript reference-wrapper ownership. `SourceLengthUnits()` returns the exact root representation unit names, separated by newlines, from OCCT `FileUnits`; it does not infer units by searching arbitrary STEP text.

`new oc.TDF_LabelSequence()` exposes `Length()` and one-based `Value(index)`. `Value` returns a label value with its real OCAF identity. `oc.datumleafLabelName(label)` resolves `TDataStd_Name` in C++ and converts the complete extended string to UTF-8. Missing names return an empty string. There is no lossy ASCII conversion or synthetic name recovery.

The first STEPCAF build, [run 48592269570](https://github.com/onealan45/datumleaf/actions/runs/48592269570), produced byte-identical payloads in two fresh containers, but correctly failed its real STEP check: the direct `ReadFile(Standard_CString)` binding exposed an unregistered `const char*` type (`PKc`). Its failed report remains evidence of that defect. The corrected binding accepts an Embind `std::string` and passes its bounded call-lifetime `c_str()` to OCCT. The application continues to call `STEPCAFControl_Reader.ReadFile`; it does not use an alternate read path to bypass the candidate check.

These APIs were checked against the fixed OCCT 7.6.2 source used by the image:

- [STEPCAFControl_Reader.hxx](https://github.com/Open-Cascade-SAS/OCCT/blob/bb368e271e24f63078129283148ce83db6b9670a/src/STEPCAFControl/STEPCAFControl_Reader.hxx): document transfer and reader accessors.
- [STEPControl_Reader.hxx](https://github.com/Open-Cascade-SAS/OCCT/blob/bb368e271e24f63078129283148ce83db6b9670a/src/STEPControl/STEPControl_Reader.hxx): target length unit and non-const `FileUnits`.
- [TDF_LabelSequence.hxx](https://github.com/Open-Cascade-SAS/OCCT/blob/bb368e271e24f63078129283148ce83db6b9670a/src/TDF/TDF_LabelSequence.hxx): actual `NCollection_Sequence<TDF_Label>` type.
- [TDataStd_Name.hxx](https://github.com/Open-Cascade-SAS/OCCT/blob/bb368e271e24f63078129283148ce83db6b9670a/src/TDataStd/TDataStd_Name.hxx) and [TCollection_ExtendedString.hxx](https://github.com/Open-Cascade-SAS/OCCT/blob/bb368e271e24f63078129283148ce83db6b9670a/src/TCollection/TCollection_ExtendedString.hxx): named label and bounded UTF-8 buffer conversion.

The candidate verifier imports a native-generated named/coloured STEP plate through this actual API and checks its Unicode name, linear RGB, source unit names, exact solid, volume, bounds and cylinders. This bounded binding check does not certify application assembly reconstruction; nested/shared definitions, occurrence placements, instance colours, AP214/AP242 and unit round trips require the separate application exchange workflow.

## Owned Analyzer destructor correction

The pinned image's actual generated `BRepCheck_Analyzer.cpp` specializes Embind `raw_destructor<BRepCheck_Analyzer>` as a no-op. The [upstream generator](https://github.com/donalffons/opencascade.js/blob/b5ff9847200016dce0d92fe747fc38a945771dc5/src/bindings.py#L157-L163) applies that rule when it sees a two-argument placement delete, even though this owned Analyzer has a public ordinary deletion path. Repeated `new BRepCheck_Analyzer(shape, true, false)`, full `IsValid_2()`, and `.delete()` therefore retain native allocations in the uncorrected core. Reusing one Analyzer with `Init` does not show that allocation slope; weakening the validity check is not the fix.

`analyzer-lifetime.py` accepts only the reviewed original or exactly patched generator and generated C++ hashes. It changes the generator exception for `BRepCheck_Analyzer` only and changes that class's existing generated no-op specialization to `delete ptr;`. Private destructors and every other class retain their original policy. Both source identities are validated before either is written. The original C++ and object were read from the pinned image build layer `sha256:718ff4f930184ca70a0e8d199eb001dc4a95b43a52724734a280de1e1b1b6a41`, whose complete compressed bytes were independently hashed.

Patching the generator alone would leave the image's old `.cpp.o` in the link. `rebuild-analyzer.py` therefore verifies the original object hash, removes only that object, and invokes the pinned `compileBindings.buildOneFile` compiler path with its original flags. It retains original/patched C++, generator and object bytes plus `analyzer-rebuild.json`. The actual linker input manifest must contain exactly that rebuilt object path and hash. The two fresh builds must also have identical patch/recompile evidence, source archives and final binaries. This is still a pinned-image relink with one explicitly rebuilt binding object; it is not a fresh compilation of every OCCT library object.

`verify-analyzer-lifetime.mjs` exercises both actual candidates with 64 warmup and 2,000 measured owned Analyzer lifetimes. It retains full geometric controls, rejects a solid missing one face, verifies the input BRep did not change, and checks the box's native volume remains 1,000 mm³. Post-warmup WASM heap growth must stay within 8 MiB. This native ownership regression is separate from T16's complete browser performance and representative-assembly acceptance.

### Reviewed shape, geometric value and builder owners

The subsequent `shape-lifetime.py` stage repairs **19 explicitly listed public owner/value destructors**: the nine `TopoDS_*` value classes, `HLRBRep_HLRToShape`, `BRepFilletAPI_MakeFillet`, `BRepFilletAPI_MakeChamfer`, and seven geometric values (`gp_Pnt`, `gp_XYZ`, `gp_Trsf`, `gp_Vec`, `gp_Dir`, `gp_Ax1`, `gp_Ax2`). It preserves the Analyzer exception and the non-public-destructor guard. Every unlisted placement-delete class retains the pinned policy. It does not install a JavaScript `Nullify()` workaround: that would release a native value too early when another Embind clone still owns it.

The generator incorrectly interprets the ordinary plus placement-delete overloads supplied by `DEFINE_STANDARD_ALLOC` as a reason to emit a no-op destructor. The pinned generated C++ for these classes confirms the no-op. The nine TopoDS values hold reference-counted `TopoDS_TShape` handles; the HLR extractor holds `Handle(HLRBRep_Algo)`; the fillet/chamfer builders contain their native builder and shape maps. The geometric values return separate native values from frequently used getters. `shape-lifetime-inputs.json` locks the exact original and patched C++ hashes, original object hashes, final generator hash and compiler driver identity. The patcher checks every source before changing any source. `rebuild-shape-lifetime.py` removes and recompiles exactly those 19 objects; the linker refuses absent, incomplete, stale, or different object evidence. Original and patched C++, generator and object bytes are retained in the source archive.

The observations in `shape-owner-baseline.json` and `geometric-value-owner-baseline.json` are failures of the earlier `4dfd4351…` core, deliberately preserved. In 2,000 measured distinct-box lifetimes the TopoDS wrappers retained 18,153,472 bytes after warmup, with all 4,128 validity checks and the volume/BRep controls intact. The HLR extractor's last Embind deletion left the algorithm reference count at 2 instead of 1. Fillet and chamfer builders each grew by 25,165,824 bytes in 2,000 construct/add/delete lifetimes. One million by-value geometric getter lifetimes grew by 25–134 MB depending on class, while the corresponding derived-constructor controls stayed flat.

The bounded audit distinguishes actual constructors from their base class: for example `GProp_GProps_1` and the Boolean `_3` constructors have real derived-class destructors even though their generated base policy is a no-op. `BRepAdaptor_Surface` and `BRepAdaptor_Curve` have no such no-op; `BRepTools_WireExplorer` is not constructed by the current product. `gp_Mat` was excluded because it is not bound in the active core. Other unlisted constructors and native getter types are outside this patch's verified scope.

Both newly built binaries must pass these additional gates:

- `verify-shape-lifetime.mjs`: nine non-null TopoDS value types, 2,064 lifetimes per type, Embind clone retention, independent native partners, full exact validity, unchanged BRep and analytic box volume, plus HLR reference-count release at the last owner. Measured heap growth is limited to 8 MiB.
- `verify-builder-lifetime.mjs`: actual 1 mm fillet/chamfer outputs remain valid and have the analytic volume after their builder and its clone are deleted; source geometry remains valid. Each class gets a fresh WASM allocator and 2,000 construct/add/delete lifetimes with the same 8 MiB bound.
- `verify-geometric-value-lifetime.mjs`: each of the seven types runs in a fresh process, with a million derived-constructor controls and a million by-value getters, unchanged mathematical values and sources, cloned-owner and independent-partner checks, and the same 8 MiB bound.

This recipe now rebuilds the Analyzer plus those 19 binding objects. It still reuses the immutable image's other OCCT/library objects, and is **not** a fresh compilation of all native sources. These ownership gates do not alter or satisfy T16's time or memory budgets. A successful candidate requires actual byte equality of both fresh builds and every native gate; the recipe and old baseline observations do not establish that a new binary has passed.

## Concrete acceptance checks

1. Native CadQuery 2.7.0 / OCP 7.8.1.1 creates a geometry-only plate with four cylindrical holes and a boss. It exports separate millimetre and inch IGES files in B-rep mode, reads each back natively, and verifies analytic volume, bounds and cylinder radii. It also exports and checks one finite open planar face.
2. The actual candidate WASM reads all three files using a millimetre target policy. It must preserve one valid solid for each plate, a valid open face for the surface, exact dimensional scale, analytic cylinders and bounded geometric tolerances. Policy restoration and temporary file deletion are asserted. Invalid text must produce zero transferred roots and a null shape. OCCT can report `IFSelect_RetDone` for an empty model, so parser status alone is insufficient acceptance evidence.
3. The candidate exports every imported shape to actual IGES bytes. The Node report records the candidate JS/WASM hashes, config hash, input hashes and output hashes.
4. The selective offset binding receives the actual solid extracted from the reader's compound, sets default whole-solid offset to zero and moves only the hole at `(40,20)` from radius 3 to 4 using `SetOffsetOnFace(face, -1)` and `GeomAbs_Intersection`. The solid must remain valid, bounds and the other three radii must remain unchanged, and volume must decrease by `pi * (4^2 - 3^2) * 8`. Its selected face history must contain one generated result, no modified result and no deletion. That result is also exported to IGES.
5. Independent native OCP reads all four actual candidate exports and checks their analytic geometry. It refuses missing/failed WASM reports, changed config or binary hashes, changed export bytes, wrong image digest/platform, or missing exact source archive.
6. Repeat the build in a second fresh container, require byte-identical core outputs, declarations, source archive and full linker-input evidence, then run checks 2–5 against both actual binaries.
7. Native OCP creates and independently reads a named/coloured millimetre STEP plate. Both actual WASM builds must import its real XCAF label, preserve `Native plate 原生板` exactly, retain its colour, report its source units and match analytic geometry. A missing binding, invalid transfer or corrupted name fails the candidate.
8. Both builds must pass the owned Analyzer lifetime regression, including valid and invalid inputs, unchanged source geometry and bounded post-warmup heap growth. The source patch and successful compilation alone do not satisfy this check.
9. Both builds must also pass the reviewed TopoDS/HLR, geometric-value and fillet/chamfer owner gates above, including last-Embind-owner and retained-result checks. All 19 recompiled objects must match the actual linker input identities.

Native and WASM runtimes are independent builds of the OCCT family. They are not different-vendor kernels. These bounded cases do not certify arbitrary IGES entities, assemblies, product names, colours, PMI, general face edits or UI integration. A failed candidate remains a failed candidate; the workflow preserves its reports and logs.

## Running and artifacts

Use the `Reproduce and independently verify Datumleaf geometry core` workflow. After core adoption, the workflow also compares both fresh outputs to `../adopted-build.json` and the actual application vendor. It supports manual dispatch and narrowly filtered pushes to `fix/release-readiness-*` / `spike/iges-core-*` only when this candidate directory or its workflow changes. Outputs remain under `reports/occt-candidate/` and `reports/occt-candidate-repeat/`; no step copies them into `src/static/vendor/`.

The artifact `occt-iges-candidate-<commit>` contains `replicad_iges_candidate.js`, `.wasm`, generated `.d.ts`, exact source archive, native input fixtures, exported IGES files, image/toolchain identity, dependency versions, original/patched native owner inputs, linker inputs and actual check reports. `occt-iges-candidate-repeat-<commit>` retains the independent second build. Require the workflow, `reproducibility.json` and both builds' `wasm-report.json`, `native-readback.json`, `analyzer-lifetime.json`, `shape-lifetime.json`, `builder-lifetime.json` and `geometric-value-lifetime.json` to pass before evaluating application integration. The first unsorted candidate's compile step took 6 minutes 29 seconds. The sorted IGES/face-offset baseline passed two fresh builds in [run 48582305752](https://github.com/onealan45/datumleaf/actions/runs/48582305752), with identical glue, WASM, declarations, source archive and linker inputs; the whole job took about 26 minutes. That success predates these additional STEP XCAF bindings and Analyzer correction and does not verify their new binary. Peak memory has not been measured. The 60-minute job setting is a limit, not an estimate. The pinned image's published compressed size is approximately 1.81 GB.

For local replay with Docker, Node 22 and the pinned native Python dependencies installed:

```sh
python3 vendor-source/occt/candidate/candidate.py prepare
```

Then execute the exact image identity, source-export and no-network build steps in `.github/workflows/occt-candidate.yml`, followed by:

```sh
node vendor-source/occt/candidate/verify-wasm.mjs
python3 vendor-source/occt/candidate/candidate.py readback
```

Use a new output directory for a repeated build so an old candidate cannot be mistaken for a new result. This source recipe does not mark the license gate, complete-PRD gate or application release gate as verified.
