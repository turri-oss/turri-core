# Merge the concerns

The features of a part were gathered into concerns group by group: each group saw only neighbouring features, so the same concern - output formatting, sessions, configuration - can come up in several groups under different names. You see one line per concern. Merge those that are the same concern into one module, named for it; keep apart those that are different. Every concern goes into exactly one module. The harness puts the modules in the order they are built. Call `submit_capture_concerns_merged` once.
