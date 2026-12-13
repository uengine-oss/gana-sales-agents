// 음성 합성(TTS) 공급자. config.json 의 tts.provider 로 고른다. 나중에 더 좋은 목소리로 바꾸려면
// providers 에 함수를 하나 더하고 provider 이름만 바꾸면 된다(워커 나머지는 그대로).
//
// 공급자 함수 규약: async (text, ttsConfig, outDir, baseName) => { file, mime, ext }
//   - file: 만든 음성 파일 경로(휴대폰에서 바로 재생되는 m4a · mp3 권장), mime: 'audio/mp4' · 'audio/mpeg'
//   - 키가 필요한 공급자는 키를 config 에 쓰지 말고 환경변수(launchd plist 의 EnvironmentVariables)로 읽는다.
// 예) providers['openai'] = async (text, cfg, outDir, base) => { const res = await fetch('https://…', { headers: { Authorization: 'Bearer ' + process.env.OPENAI_API_KEY }, … }); … };
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

function run(cmd, args, input) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['pipe', 'ignore', 'pipe'] });
    let err = ''; p.stderr.on('data', (d) => { err += d; });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} 종료 코드 ${code}: ${err.slice(0, 200)}`))));
    p.stdin.end(input || '');
  });
}

export const providers = {
  // 키 없이 이 Mac 에서 되는 기본 음성(macOS 의 say + afconvert)
  'macos-say': async (text, cfg, outDir, base) => {
    const aiff = path.join(outDir, base + '.aiff'), m4a = path.join(outDir, base + '.m4a');
    await run('/usr/bin/say', ['-v', cfg.voice || 'Yuna', '-r', String(cfg.rate || 185), '-o', aiff, '-f', '-'], text);
    await run('/usr/bin/afconvert', ['-f', 'm4af', '-d', 'aac', '-b', '48000', aiff, m4a]);
    fs.rmSync(aiff, { force: true });
    return { file: m4a, mime: 'audio/mp4', ext: 'm4a' };
  },
};

export async function synthesize(text, cfg, outDir, baseName) {
  const p = providers[cfg.provider];
  if (!p) throw new Error(`알 수 없는 TTS 공급자: ${cfg.provider} (사용 가능: ${Object.keys(providers).join(', ')})`);
  fs.mkdirSync(outDir, { recursive: true });
  return p(text, cfg, outDir, baseName);
}
