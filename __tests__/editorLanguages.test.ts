import { CODE_MIRROR_LANGUAGES } from '../src/components/CodeMirrorBundle';
import { languageForFile } from '../src/components/editorLanguages';

describe('languageForFile', () => {
    it.each([
        ['app.js', 'javascript'],
        ['App.TSX', 'javascript'],
        ['data.json', 'json'],
        ['script.py', 'python'],
        ['index.html', 'html'],
        ['style.scss', 'css'],
        ['README.md', 'markdown'],
        ['main.rs', 'rust'],
        ['config.yml', 'yaml'],
        ['query.sql', 'sql'],
    ])('%s -> %s', (fileName, group) => {
        expect(languageForFile(fileName)?.group).toBe(group);
    });

    it('passes language options for TypeScript and JSX', () => {
        expect(languageForFile('a.tsx')).toEqual({ group: 'javascript', options: { jsx: true, typescript: true } });
        expect(languageForFile('a.ts')?.options).toEqual({ typescript: true });
    });

    it('maps small languages to the legacy bundle with a mode', () => {
        expect(languageForFile('build.sh')).toEqual({ group: 'legacy', options: { mode: 'shell' } });
        expect(languageForFile('Program.cs')?.options).toEqual({ mode: 'csharp' });
    });

    it('recognises well-known file names without extension', () => {
        expect(languageForFile('Dockerfile')?.options).toEqual({ mode: 'dockerFile' });
        expect(languageForFile('Makefile')?.group).toBe('legacy');
        expect(languageForFile('.gitignore')?.group).toBe('legacy');
    });

    it('uses only the last path segment', () => {
        expect(languageForFile('some/dir.py/notes')).toBeNull();
        expect(languageForFile('C:\\code\\tool.go')?.group).toBe('go');
    });

    it('returns null for plain text and unknown files', () => {
        expect(languageForFile('notes.txt')).toBeNull();
        expect(languageForFile('archive.xyz')).toBeNull();
        expect(languageForFile('LICENSE')).toBeNull();
        expect(languageForFile('')).toBeNull();
        expect(languageForFile(undefined)).toBeNull();
        expect(languageForFile(null)).toBeNull();
    });

    it('only uses groups that exist in the generated bundle', () => {
        // Guards against editorLanguages.ts and scripts/build-editor.mjs getting out of sync.
        const names = ['a.js', 'a.json', 'a.py', 'a.html', 'a.css', 'a.md', 'a.xml', 'a.java', 'a.cpp',
            'a.rs', 'a.go', 'a.php', 'a.sql', 'a.yaml', 'a.sh'];
        for (const name of names) {
            const group = languageForFile(name)!.group;
            expect(CODE_MIRROR_LANGUAGES[group]).toEqual(expect.any(String));
        }
    });
});
