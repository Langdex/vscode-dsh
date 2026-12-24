import type { CSSProperties, ReactElement } from 'react'

import icon_typescript from '../assets/file-icons/typescript.svg'
import icon_react from '../assets/file-icons/react.svg'
import icon_javascript from '../assets/file-icons/javascript.svg'
import icon_json from '../assets/file-icons/json.svg'
import icon_markdown from '../assets/file-icons/markdown.svg'
import icon_css from '../assets/file-icons/css.svg'
import icon_sass from '../assets/file-icons/sass.svg'
import icon_less from '../assets/file-icons/less.svg'
import icon_html from '../assets/file-icons/html.svg'
import icon_xml from '../assets/file-icons/xml.svg'
import icon_yml from '../assets/file-icons/yml.svg'
import icon_python from '../assets/file-icons/python.svg'
import icon_go2 from '../assets/file-icons/go2.svg'
import icon_c from '../assets/file-icons/c.svg'
import icon_cpp from '../assets/file-icons/cpp.svg'
import icon_c_sharp from '../assets/file-icons/c-sharp.svg'
import icon_java from '../assets/file-icons/java.svg'
import icon_kotlin from '../assets/file-icons/kotlin.svg'
import icon_ruby from '../assets/file-icons/ruby.svg'
import icon_php from '../assets/file-icons/php.svg'
import icon_rust from '../assets/file-icons/rust.svg'
import icon_shell from '../assets/file-icons/shell.svg'
import icon_powershell from '../assets/file-icons/powershell.svg'
import icon_windows from '../assets/file-icons/windows.svg'
import icon_swift from '../assets/file-icons/swift.svg'
import icon_dart from '../assets/file-icons/dart.svg'
import icon_vue from '../assets/file-icons/vue.svg'
import icon_svelte from '../assets/file-icons/svelte.svg'
import icon_scala from '../assets/file-icons/scala.svg'
import icon_lua from '../assets/file-icons/lua.svg'
import icon_r from '../assets/file-icons/r.svg'
import icon_db from '../assets/file-icons/db.svg'
import icon_graphql from '../assets/file-icons/graphql.svg'
import icon_docker from '../assets/file-icons/docker.svg'
import icon_git from '../assets/file-icons/git.svg'
import icon_gitignore from '../assets/file-icons/gitignore.svg'
import icon_npm from '../assets/file-icons/npm.svg'
import icon_yarn from '../assets/file-icons/yarn.svg'
import icon_config from '../assets/file-icons/config.svg'
import icon_settings from '../assets/file-icons/settings.svg'
import icon_tsconfig from '../assets/file-icons/tsconfig.svg'
import icon_info from '../assets/file-icons/info.svg'
import icon_license from '../assets/file-icons/license.svg'
import icon_todo from '../assets/file-icons/todo.svg'
import icon_time_cop from '../assets/file-icons/time_cop.svg'
import icon_pdf from '../assets/file-icons/pdf.svg'
import icon_image from '../assets/file-icons/image.svg'
import icon_zip from '../assets/file-icons/zip.svg'
import icon_csv from '../assets/file-icons/csv.svg'
import icon_lock from '../assets/file-icons/lock.svg'
import icon_editorconfig from '../assets/file-icons/editorconfig.svg'
import icon_eslint from '../assets/file-icons/eslint.svg'
import icon_stylelint from '../assets/file-icons/stylelint.svg'
import icon_makefile from '../assets/file-icons/makefile.svg'
import icon_terraform from '../assets/file-icons/terraform.svg'
import icon_gradle from '../assets/file-icons/gradle.svg'
import icon_maven from '../assets/file-icons/maven.svg'
import icon_project from '../assets/file-icons/project.svg'
import icon_svg from '../assets/file-icons/svg.svg'
import mask_rust from '../assets/file-icons/masks/rust.svg'
import mask_shell from '../assets/file-icons/masks/shell.svg'
import mask_gitignore from '../assets/file-icons/masks/gitignore.svg'
import mask_csv from '../assets/file-icons/masks/csv.svg'
import mask_settings from '../assets/file-icons/masks/settings.svg'
import mask_editorconfig from '../assets/file-icons/masks/editorconfig.svg'
import mask_stylelint from '../assets/file-icons/masks/stylelint.svg'
import mask_makefile from '../assets/file-icons/masks/makefile.svg'
import mask_project from '../assets/file-icons/masks/project.svg'
import mask_svg from '../assets/file-icons/masks/svg.svg'

interface FileIconLayers {
  readonly image: string
  readonly mask?: string
}

const FILE_ICONS = {
  typescript: { image: icon_typescript },
  react: { image: icon_react },
  javascript: { image: icon_javascript },
  json: { image: icon_json },
  markdown: { image: icon_markdown },
  css: { image: icon_css },
  sass: { image: icon_sass },
  less: { image: icon_less },
  html: { image: icon_html },
  xml: { image: icon_xml },
  yml: { image: icon_yml },
  python: { image: icon_python },
  go2: { image: icon_go2 },
  c: { image: icon_c },
  cpp: { image: icon_cpp },
  c_sharp: { image: icon_c_sharp },
  java: { image: icon_java },
  kotlin: { image: icon_kotlin },
  ruby: { image: icon_ruby },
  php: { image: icon_php },
  rust: { image: icon_rust, mask: mask_rust },
  shell: { image: icon_shell, mask: mask_shell },
  powershell: { image: icon_powershell },
  windows: { image: icon_windows },
  swift: { image: icon_swift },
  dart: { image: icon_dart },
  vue: { image: icon_vue },
  svelte: { image: icon_svelte },
  scala: { image: icon_scala },
  lua: { image: icon_lua },
  r: { image: icon_r },
  db: { image: icon_db },
  graphql: { image: icon_graphql },
  docker: { image: icon_docker },
  git: { image: icon_git },
  gitignore: { image: icon_gitignore, mask: mask_gitignore },
  npm: { image: icon_npm },
  yarn: { image: icon_yarn },
  config: { image: icon_config },
  settings: { image: icon_settings, mask: mask_settings },
  tsconfig: { image: icon_tsconfig },
  info: { image: icon_info },
  license: { image: icon_license },
  todo: { image: icon_todo },
  time_cop: { image: icon_time_cop },
  pdf: { image: icon_pdf },
  image: { image: icon_image },
  zip: { image: icon_zip },
  csv: { image: icon_csv, mask: mask_csv },
  lock: { image: icon_lock },
  editorconfig: { image: icon_editorconfig, mask: mask_editorconfig },
  eslint: { image: icon_eslint },
  stylelint: { image: icon_stylelint, mask: mask_stylelint },
  makefile: { image: icon_makefile, mask: mask_makefile },
  terraform: { image: icon_terraform },
  gradle: { image: icon_gradle },
  maven: { image: icon_maven },
  project: { image: icon_project, mask: mask_project },
  svg: { image: icon_svg, mask: mask_svg },
} as const satisfies Record<string, FileIconLayers>

export type FileIconName = keyof typeof FILE_ICONS

export interface ResolvedFileIcon {
  readonly name: FileIconName
  readonly base: string
  /** A second, currentColor-tinted layer from VS Code's images-color-masks set. */
  readonly foregroundMask?: string
}

// Exact lower-case basenames take precedence over the extension table.
// These associations are DSH's own view of common project files; they are not copied from the VS Code theme manifest.
const FILE_NAMES: Readonly<Record<string, FileIconName>> = {
  readme: 'info',
  'readme.md': 'info',
  'readme.rst': 'info',
  'readme.txt': 'info',
  license: 'license',
  'license.md': 'license',
  'license.txt': 'license',
  licence: 'license',
  'licence.md': 'license',
  'licence.txt': 'license',
  copying: 'license',
  'copying.md': 'license',
  contributing: 'license',
  'contributing.md': 'license',
  'contributing.txt': 'license',
  todo: 'todo',
  'todo.md': 'todo',
  'todo.txt': 'todo',
  changelog: 'time_cop',
  'changelog.md': 'time_cop',
  'changelog.txt': 'time_cop',
  changes: 'time_cop',
  'changes.md': 'time_cop',
  'changes.txt': 'time_cop',
  history: 'time_cop',
  'history.md': 'time_cop',
  'history.txt': 'time_cop',
  version: 'time_cop',
  'version.md': 'time_cop',
  'version.txt': 'time_cop',
  'tsconfig.json': 'tsconfig',
  'jsconfig.json': 'tsconfig',
  'settings.json': 'settings',
  'package.json': 'npm',
  'package-lock.json': 'npm',
  'npm-shrinkwrap.json': 'npm',
  npmrc: 'npm',
  '.npmrc': 'npm',
  '.npmignore': 'npm',
  'npm-debug.log': 'npm',
  'yarn.lock': 'yarn',
  '.yarnrc': 'yarn',
  '.yarnrc.yml': 'yarn',
  '.gitignore': 'gitignore',
  '.dockerignore': 'gitignore',
  '.eslintignore': 'gitignore',
  '.prettierignore': 'gitignore',
  '.stylelintignore': 'gitignore',
  '.git-blame-ignore-revs': 'gitignore',
  '.gitattributes': 'git',
  '.gitconfig': 'git',
  '.gitmodules': 'git',
  '.gitkeep': 'git',
  '.editorconfig': 'editorconfig',
  '.eslintrc': 'eslint',
  '.eslintrc.js': 'eslint',
  '.eslintrc.cjs': 'eslint',
  '.eslintrc.json': 'eslint',
  '.eslintrc.ts': 'eslint',
  '.eslintrc.yml': 'eslint',
  '.eslintrc.yaml': 'eslint',
  'eslint.config.js': 'eslint',
  'eslint.config.mjs': 'eslint',
  'eslint.config.cjs': 'eslint',
  'eslint.config.ts': 'eslint',
  '.stylelintrc': 'stylelint',
  '.stylelintrc.js': 'stylelint',
  '.stylelintrc.cjs': 'stylelint',
  '.stylelintrc.json': 'stylelint',
  '.stylelintrc.yml': 'stylelint',
  '.stylelintrc.yaml': 'stylelint',
  'stylelint.config.js': 'stylelint',
  'stylelint.config.mjs': 'stylelint',
  'stylelint.config.cjs': 'stylelint',
  'stylelint.config.ts': 'stylelint',
  dockerfile: 'docker',
  containerfile: 'docker',
  makefile: 'makefile',
  gnumakefile: 'makefile',
  'cmakelists.txt': 'makefile',
  gemfile: 'ruby',
  rakefile: 'ruby',
  'pom.xml': 'maven',
  mvnw: 'maven',
  '.env': 'config',
  '.babelrc': 'config',
  '.babelrc.json': 'config',
  'babel.config.js': 'config',
  '.browserslistrc': 'config',
  browserslist: 'config',
  '.prettierrc': 'config',
  '.prettierrc.js': 'config',
  '.prettierrc.cjs': 'config',
  '.prettierrc.json': 'config',
  '.prettierrc.yml': 'config',
  '.prettierrc.yaml': 'config',
  'prettier.config.js': 'config',
  'prettier.config.cjs': 'config',
  'prettier.config.mjs': 'config',
  'prettier.config.ts': 'config',
}

const EXTENSION_ICONS: Readonly<Record<string, FileIconName>> = {
  ts: 'typescript',
  cts: 'typescript',
  mts: 'typescript',
  tsx: 'react',
  jsx: 'react',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  es: 'javascript',
  es5: 'javascript',
  es6: 'javascript',
  json: 'json',
  jsonc: 'json',
  jsonl: 'json',
  json5: 'json',
  cson: 'json',
  md: 'markdown',
  mdx: 'markdown',
  markdown: 'markdown',
  css: 'css',
  postcss: 'css',
  scss: 'sass',
  sass: 'sass',
  less: 'less',
  html: 'html',
  htm: 'html',
  xhtml: 'html',
  astro: 'html',
  xml: 'xml',
  xsl: 'xml',
  xslt: 'xml',
  plist: 'xml',
  xaml: 'xml',
  yml: 'yml',
  yaml: 'yml',
  py: 'python',
  pyi: 'python',
  pyw: 'python',
  go: 'go2',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  hxx: 'cpp',
  hh: 'cpp',
  cs: 'c_sharp',
  csx: 'c_sharp',
  java: 'java',
  kt: 'kotlin',
  kts: 'kotlin',
  rb: 'ruby',
  rake: 'ruby',
  gemspec: 'ruby',
  php: 'php',
  phtml: 'php',
  rs: 'rust',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  fish: 'shell',
  ksh: 'shell',
  ps1: 'powershell',
  psm1: 'powershell',
  psd1: 'powershell',
  cmd: 'windows',
  bat: 'windows',
  swift: 'swift',
  dart: 'dart',
  vue: 'vue',
  svelte: 'svelte',
  scala: 'scala',
  sc: 'scala',
  lua: 'lua',
  r: 'r',
  rmd: 'r',
  sql: 'db',
  sqlite: 'db',
  sqlite3: 'db',
  graphql: 'graphql',
  gql: 'graphql',
  graphqls: 'graphql',
  toml: 'config',
  ini: 'config',
  properties: 'config',
  cfg: 'config',
  conf: 'config',
  env: 'config',
  pdf: 'pdf',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  webp: 'image',
  bmp: 'image',
  ico: 'image',
  avif: 'image',
  tif: 'image',
  tiff: 'image',
  heic: 'image',
  zip: 'zip',
  jar: 'zip',
  war: 'zip',
  '7z': 'zip',
  rar: 'zip',
  tar: 'zip',
  gz: 'zip',
  tgz: 'zip',
  bz2: 'zip',
  xz: 'zip',
  csv: 'csv',
  tsv: 'csv',
  key: 'lock',
  pem: 'lock',
  crt: 'lock',
  cer: 'lock',
  p12: 'lock',
  pfx: 'lock',
  lock: 'lock',
  mk: 'makefile',
  tf: 'terraform',
  tfvars: 'terraform',
  hcl: 'terraform',
  gradle: 'gradle',
  sln: 'project',
  csproj: 'project',
  vbproj: 'project',
  fsproj: 'project',
  vcxproj: 'project',
  xcodeproj: 'project',
  pbxproj: 'project',
  'code-workspace': 'project',
  svg: 'svg',
}

function basename(filePath: string): string {
  const lastSeparator = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'))
  return filePath.slice(lastSeparator + 1).toLowerCase()
}

function iconNameForBasename(name: string): FileIconName | undefined {
  const exact = FILE_NAMES[name]
  if (exact !== undefined) return exact
  if (name.startsWith('.env.') || name.startsWith('dockerfile.')) {
    return name.startsWith('.env.') ? 'config' : 'docker'
  }
  if (name.endsWith('.gradle.kts')) return 'gradle'
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return undefined
  return EXTENSION_ICONS[name.slice(dot + 1)]
}

/** Resolve a relative file path to its bundled icon layers, or undefined for an unknown type. */
export function fileIconForPath(filePath: string): ResolvedFileIcon | undefined {
  const name = iconNameForBasename(basename(filePath))
  if (name === undefined) return undefined
  const layers: FileIconLayers = FILE_ICONS[name]
  return layers.mask === undefined
    ? { name, base: layers.image }
    : { name, base: layers.image, foregroundMask: layers.mask }
}

export interface FileIconProps {
  readonly filePath: string
  readonly className?: string
}

/** Decorative, fixed-color file mark for a chip; renders nothing for an unknown type. */
export function FileIcon({ filePath, className }: FileIconProps): ReactElement | null {
  const icon = fileIconForPath(filePath)
  if (icon === undefined) return null
  const maskStyle =
    icon.foregroundMask === undefined
      ? undefined
      : ({ '--dsh-file-icon-mask': `url("${icon.foregroundMask}")` } as CSSProperties)
  return (
    <span
      className={className === undefined ? 'dsh-file-icon' : `dsh-file-icon ${className}`}
      data-file-icon={icon.name}
      aria-hidden="true"
    >
      <img className="dsh-file-icon__layer" src={icon.base} alt="" draggable={false} />
      {maskStyle === undefined ? null : (
        <span className="dsh-file-icon__layer dsh-file-icon__foreground" style={maskStyle} />
      )}
    </span>
  )
}
