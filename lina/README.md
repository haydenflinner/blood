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

## Programs with a window

A program whose model implements `ui::Face` and ends with `ui::run(title, model)` is a desktop app and a web page from the same file (`lina/examples/ui/` has four):

```sh
lina test app.lina                              # the checks click, type and drag without a window
lina build app.lina -o app                      # native binary, about 1.5 MB
lina build app.lina --target web -o site        # site/ holds surface.wasm, the host scripts and index.html
lina build app.lina --target web -o site --watch  # rebuild on save (about 2 s); the open page reloads itself
```

Serve `site/` with any static file server and open `index.html`. The first program with a window copies the UI toolkit (about 8 MB) into `~/.cache/lina/ws-ui`; set `LINA_OUT` to move both workspaces.

## In an editor

`lina lsp` is a language server on stdin and stdout: diagnostics as you type (under 1 ms for a 150-line file), hover (types with their units, signatures), go to definition, document symbols, and completion after `.` and `::`. It never runs `blood`, so it answers while a test run is in progress. Point any LSP client at the command `lina lsp` for files ending in `.lina`.

## When something traps

A run-time trap inside a function (an index past the end, a failed `where`, division by zero) is reported at the `.lina` line and column, and a failed `check` shows its line and source.
