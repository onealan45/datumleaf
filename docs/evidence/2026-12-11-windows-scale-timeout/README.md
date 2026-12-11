# Windows rich-equipment opening diagnostic — failed

This is a retained failure, not T16 release evidence.

- Source: `7ddc7fcedca2cc98536b951155d33178390bc92c`.
- HTML: 20,373,524 bytes; SHA-256 `0d2d27e75b5151ab0caa820f2aad188ed1b1d70ef9f4dfdbf7a64570f93cb76d`.
- Case: the original rich 1,000-definition / 10,000-occurrence fixture, generated from the recorded source. No substitute boxes or reduced document were used.
- Environment: visible Windows Chrome; actual WebGL renderer reported NVIDIA GeForce RTX 4060 Laptop GPU. The raw report includes the CPU, OS, browser and memory inventory.
- Execution: began at 18:23 Taipei on 2026-12-11. The diagnostic allowed 900 seconds for loading, with no soak or open/close cycles. It did not finish opening or produce an exact-geometry acceptance result.

The last completed memory sample was at 535.5 seconds. Across the 107 completed samples, maximum summed browser-process private memory was approximately 1,932.4 MiB, below the configured 4,096 MiB budget. Sampling then stalled; this is **not** an upper bound for the rest of the run and cannot establish memory acceptance. The earlier main renderer PID was absent when inspected later. The recorded data do not establish why it disappeared.

At 18:38:57 Taipei, an external supervisor saved its observation and closed only the owned test browser after the loading deadline. The browser-disconnected failure in the final report is therefore an effect of that deliberate cleanup. It must not be described as proof of a spontaneous browser crash. The raw report has no successful exact model, latency result or formal performance acceptance.

The test exposed a separate harness defect: creating or detaching a CDP memory session and waiting for monitor shutdown could remain pending. The follow-up change adds host deadlines, early failure persistence, explicit page-close diagnostics and bounded cleanup. It does not change the product geometry, the fixture, the 900-second diagnostic loading limit or the release performance criteria.

`diagnostic-evidence.zip` contains the unchanged final report, the separately captured supervisor observation and the runner log. Archive size: 22,058 bytes. SHA-256: `bed9aed2a48cc10399101a87d05ebed4b41e58c8239108efe132d2b30e1ad464`.
