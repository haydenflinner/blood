# Lina′

Edit, save, and get a complete verdict in under a second:

```sh
lina new timer                  # write timer.lina with a struct, fn, and two checks (add --ui for a view)
lina check timer.lina           # parse and type-check with source underlines and did-you-mean hints
lina test timer.lina            # run every check line
lina test --watch timer.lina    # re-run on save (50ms poll), clearing and printing the verdict time
lina test lina/examples         # run every example, including lina/examples/ui/
lina check --json timer.lina    # machine-readable report (schema_version: 1)
lina test --json timer.lina     # checks, diffs, and refusals as JSON
lina check --compact timer.lina # one line per refusal (also the default when not a tty)
lina emit timer.lina            # inspect the elaborated Blood code and check tests
lina run timer.lina             # run top-level statements (or `lina build -o out timer.lina`)
```

Colors turn on only for a terminal and honor `NO_COLOR`.
