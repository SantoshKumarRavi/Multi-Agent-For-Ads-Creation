import { mkdir, access, writeFile, readFile } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Optional Windows setup utility: download Piper and its voice model, print checksums, and record source/license metadata.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const destination = path.join(root,'backend','tools','piper');
const voices = path.join(destination,'voices');
await mkdir(voices,{recursive:true});
const files = [
  {name:'piper_windows_amd64.zip',url:'https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_windows_amd64.zip',file:path.join(destination,'piper_windows_amd64.zip')},
  ...['en_US-ljspeech-medium.onnx','en_US-ljspeech-medium.onnx.json','MODEL_CARD'].map(name=>({name,url:`https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/ljspeech/medium/${name}`,file:path.join(voices,name)})),
];
for (const file of files) {
  let exists = false;
  try { await access(file.file); exists=true; } catch {}
  if (!exists) {
    const response = await fetch(file.url,{signal:AbortSignal.timeout(180000)});
    if (!response.ok || !response.body) throw new Error(`Download failed for ${file.name}, HTTP ${response.status}`);
    await pipeline(Readable.fromWeb(response.body),createWriteStream(file.file));
  }
  console.log(file.name,createHash('sha256').update(await readFile(file.file)).digest('hex'));
}
const executable = path.join(destination,'piper','piper.exe');
try { await access(executable); }
catch {
  await promisify(execFile)('powershell.exe',['-NoProfile','-Command',`Expand-Archive -LiteralPath '${files[0].file.replace(/'/g,"''")}' -DestinationPath '${destination.replace(/'/g,"''")}' -Force`]);
}
await access(executable);
console.log('Piper installed at',executable);
console.log('Voice model at',path.join(voices,'en_US-ljspeech-medium.onnx'));
await writeFile(path.join(destination,'sources.json'),JSON.stringify({piperRelease:'2023.11.14-2',voice:'en_US-ljspeech-medium',datasetLicense:'public domain',files:files.map(({name,url})=>({name,url}))},null,2));
