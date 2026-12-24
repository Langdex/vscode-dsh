# Bundled file-type icons

This directory contains a curated subset of the **VS Code Modern Color Icons** artwork bundled with Visual Studio Code. The SVGs are copied unmodified from the built-in `theme-modern-icons` extension (VS Code 1.150.0, commit `c1c08d4bc39acf595a956a93846b9cd257d466af`, upstream repository [microsoft/vscode](https://github.com/microsoft/vscode)). The upstream extension declares the MIT license; see `LICENSE-vscode.txt`.

- `*.svg` are the colored base layers (`fileicons/images-color`).
- `masks/*.svg` are the matching foreground masks (`fileicons/images-color-masks`) for neutral or adaptive artwork. The webview overlays them with `currentColor`.

The upstream extension ships two icon themes. The DSH webview does not read the user's active VS Code icon theme or override its icons; it bundles this fixed color set and resolves files locally from their relative path. The filename-to-icon table in `apps/webview/src/ui/file-icons.tsx` is a DSH mapping for common languages and project files, not an upstream VS Code association table. In particular, `.tsx`/`.jsx` use the React mark, `.cmd`/`.bat` use the Windows mark, and changelogs use the neutral history mark, matching the editor's file tabs.

The icons are decorative; filenames and code-selection line numbers remain visible next to them. Unsupported file types keep the existing generic code icon.
