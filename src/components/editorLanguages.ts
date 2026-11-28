// Picks the syntax highlighting for a file. `group` is a key of CODE_MIRROR_LANGUAGES
// (see scripts/build-editor.mjs); `options` is passed to that language's factory.
export interface LanguageSpec {
    group: string;
    options?: Record<string, unknown>;
}

const legacy = (mode: string): LanguageSpec => ({ group: 'legacy', options: { mode } });
const g = (group: string, options?: Record<string, unknown>): LanguageSpec => ({ group, options });

const BY_EXTENSION: Record<string, LanguageSpec> = {
    js: g('javascript'), mjs: g('javascript'), cjs: g('javascript'),
    jsx: g('javascript', { jsx: true }),
    ts: g('javascript', { typescript: true }), mts: g('javascript', { typescript: true }), cts: g('javascript', { typescript: true }),
    tsx: g('javascript', { jsx: true, typescript: true }),
    json: g('json'), jsonc: g('json'), geojson: g('json'), webmanifest: g('json'),
    py: g('python'), pyw: g('python'),
    html: g('html'), htm: g('html'), vue: g('html'), svelte: g('html'),
    xml: g('xml'), svg: g('xml'), plist: g('xml'), xaml: g('xml'), csproj: g('xml'), gpx: g('xml'), kml: g('xml'),
    css: g('css'), scss: g('css'), less: g('css'),
    md: g('markdown'), markdown: g('markdown'),
    java: g('java'),
    c: g('cpp'), h: g('cpp'), cpp: g('cpp'), cc: g('cpp'), cxx: g('cpp'), hpp: g('cpp'), ino: g('cpp'),
    rs: g('rust'),
    go: g('go'),
    php: g('php'),
    sql: g('sql'),
    yaml: g('yaml'), yml: g('yaml'),
    cs: legacy('csharp'),
    kt: legacy('kotlin'), kts: legacy('kotlin'),
    scala: legacy('scala'),
    dart: legacy('dart'),
    swift: legacy('swift'),
    rb: legacy('ruby'),
    lua: legacy('lua'),
    sh: legacy('shell'), bash: legacy('shell'), zsh: legacy('shell'),
    ps1: legacy('powerShell'),
    toml: legacy('toml'),
    ini: legacy('properties'), cfg: legacy('properties'), conf: legacy('properties'),
    properties: legacy('properties'), env: legacy('properties'),
    diff: legacy('diff'), patch: legacy('diff'),
};

const BY_NAME: Record<string, LanguageSpec> = {
    dockerfile: legacy('dockerFile'),
    makefile: legacy('shell'),
    '.bashrc': legacy('shell'),
    '.zshrc': legacy('shell'),
    '.profile': legacy('shell'),
    '.gitignore': legacy('properties'),
    '.editorconfig': legacy('properties'),
};

export function languageForFile(fileName?: string | null): LanguageSpec | null {
    if (!fileName) return null;
    const name = (fileName.split(/[\\/]/).pop() || '').toLowerCase();
    if (BY_NAME[name]) return BY_NAME[name];
    const dot = name.lastIndexOf('.');
    if (dot < 0) return null;
    return BY_EXTENSION[name.slice(dot + 1)] || null;
}
