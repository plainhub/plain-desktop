const extensions = new Set([
  'asp', 'aspx', 'astro', 'awk', 'bash', 'bat', 'bzl', 'c',
  'c++', 'cc', 'cfg', 'cjs', 'cmake', 'cmd', 'conf', 'cpp',
  'cs', 'css', 'csv', 'cts', 'cxx', 'dart', 'diff', 'fish',
  'fs', 'fsx', 'go', 'gql', 'gradle', 'graphql', 'graphqls', 'h',
  'h++', 'hh', 'hpp', 'htm', 'html', 'hxx', 'ini', 'inl',
  'ipp', 'java', 'jl', 'js', 'json', 'jsonc', 'jsx', 'kt',
  'kts', 'less', 'log', 'lua', 'm', 'markdown', 'md', 'mjs',
  'mk', 'mm', 'mts', 'ninja', 'opml', 'ovpn', 'patch', 'php',
  'pl', 'plist', 'pm', 'properties', 'proto', 'ps1', 'psd1', 'psm1',
  'py', 'r', 'rb', 'rs', 'rtf', 'sass', 'scala', 'scss',
  'sed', 'sh', 'sql', 'srt', 'svelte', 'swift', 'tex', 'toml',
  'ts', 'tsv', 'tsx', 'txt', 'vb', 'vue', 'vtt', 'xml',
  'yaml', 'yml', 'zsh',
])

const names = new Set([
  '.dockerignore', '.editorconfig', '.env', '.gitattributes', '.gitignore', '.gitmodules', '.htaccess', '.npmignore',
  '.npmrc', 'authors', 'changelog', 'containerfile', 'copying', 'dockerfile', 'gnumakefile', 'license',
  'makefile', 'readme',
])

export function isTextFile(path: string): boolean {
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1).toLowerCase()
  const dot = name.lastIndexOf('.')
  return names.has(name) || (dot >= 0 && extensions.has(name.slice(dot + 1)))
}
