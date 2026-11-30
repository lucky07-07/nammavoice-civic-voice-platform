import {bundle} from '@remotion/bundler'
import {openBrowser, renderMedia, renderStill, selectComposition} from '@remotion/renderer'
import {chromium} from 'playwright'
import {copyFile, mkdir, stat} from 'node:fs/promises'
import {renameSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join, resolve} from 'node:path'
import {spawnSync} from 'node:child_process'

const submission = fileURLToPath(new URL('..', import.meta.url))
const work = join(submission, '.work')
const publicDir = join(work, 'motion-assets')
const captures = process.env.NAMMAVOICE_CAPTURE_DIR || join(work, 'capture')
const output = join(work, 'picture.mp4')
const command = process.argv[2] || 'render'

function run(program, args) {
  const result = spawnSync(program, args, {encoding: 'utf8', windowsHide: true})
  if (result.error || result.status !== 0) {
    throw new Error(result.error?.message || result.stderr || result.stdout)
  }
  return result.stdout
}
async function exists(path) {
  try {
    return (await stat(path)).size > 0
  } catch {
    return false
  }
}
async function prepare(name) {
  for (const extension of ['.webm', '.mp4', '.mov']) {
    const original = join(captures, name + extension)
    if (!(await exists(original))) continue
    const clip = name + '.mp4'
    const still = name + '-hold.png'
    const videoPath = join(publicDir, clip)
    run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', original,
      '-vf', 'fps=30,scale=1440:-2', '-an', '-c:v', 'libx264', '-threads', '3',
      '-preset', 'veryfast', '-crf', '17', '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart', videoPath])
    const duration = Number(run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', videoPath]))
    const frames = Math.max(0, Math.floor(duration * 30) - 3)
    run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(frames / 30),
      '-i', videoPath, '-frames:v', '1', '-update', '1', join(publicDir, still)])
    return {clip, still, frames}
  }
  const png = join(captures, name + '.png')
  if (command === 'render') throw new Error('Required Playwright recording missing: ' + name + ' in ' + captures)
  if (!(await exists(png))) return null
  const still = name + '-hold.png'
  await copyFile(png, join(publicDir, still))
  return {still}
}
function master() {
  const speech = join(work, 'speech.wav')
  const score = join(work, 'original-score.wav')
  const final = join(submission, 'nammavoice-demo.mp4')
  const mastered = join(work, 'nammavoice-demo.master.mp4')
  const mix = [
    '[1:a]highpass=f=65,acompressor=threshold=0.09:ratio=3:attack=15:release=170:makeup=1.45,volume=1.13,pan=stereo|c0=c0|c1=c0,asplit[voice][key]',
    '[2:a]volume=0.37[music]',
    '[music][key]sidechaincompress=threshold=0.035:ratio=5:attack=38:release=630[bed]',
    '[voice][bed]amix=inputs=2:weights=1 1:normalize=0,alimiter=limit=0.89:level=false:latency=true[a]',
  ].join(';')
  run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', output,
    '-i', speech, '-i', score, '-i', join(submission,'subtitles.srt'), '-filter_complex', mix,
    '-map', '0:v:0', '-map', '[a]', '-map', '3:s:0',
    '-c:v', 'copy',
    '-c:a', 'aac', '-b:a', '192k',
    '-c:s','mov_text','-metadata:s:s:0','language=eng','-disposition:s:0','default',
    '-t', '175', '-movflags', '+faststart', mastered])
  renameSync(mastered, final)
  console.log(run('ffprobe', ['-v', 'error', '-show_entries',
    'format=duration,size:stream=codec_name,width,height,r_frame_rate,pix_fmt,sample_rate,channels',
    '-of', 'json', final]))
}

if(command === 'master') {
  master()
} else {
  await mkdir(publicDir, {recursive:true})
  run('ffmpeg', ['-hide_banner','-loglevel','error','-y','-f','lavfi','-i',
    'color=gray:size=320x320:duration=1,format=gray,noise=alls=40:allf=u', '-frames:v','1','-update','1',join(publicDir,'texture.png')])
  const assets = {}
  if (command !== 'design') {
    for (const name of ['report','duplicates','tracker','desk']) {
      const asset = await prepare(name)
      if (asset) assets[name] = asset
    }
  }
  const inputProps = {assets, reportMode:process.env.NAMMAVOICE_REPORT_MODE || 'bodhan', language:'Kannada demo audio'}
  const serveUrl = await bundle({
    entryPoint:resolve(submission, 'scripts', 'Motion.jsx'),
    publicDir,
    outDir:join(work, 'motion-bundle'),
  })
  const browserExecutable = process.env.REMOTION_BROWSER_PATH || chromium.executablePath()
  const chromiumOptions = {gl:'angle'}
  const browser = await openBrowser('chrome', {browserExecutable, chromiumOptions})
  try {
    const cover = await selectComposition({serveUrl, id:'NammaVoiceThumbnail', puppeteerInstance:browser})
    await renderStill({
      serveUrl, composition:cover, puppeteerInstance:browser, frame:75,
      imageFormat:'png', scale:2/3, output:join(submission, 'nammavoice-thumbnail.png'),
    })
    const composition = await selectComposition({serveUrl, id:'NammaVoiceLaunch', inputProps, puppeteerInstance:browser})
    if (command !== 'render') {
      const at = [4,12,20,31,44,62,79,91,107,118,137,154,171]
      const stills = join(work, 'frames')
      await mkdir(stills, {recursive:true})
      for (const second of at) {
        await renderStill({
          serveUrl, composition, inputProps, puppeteerInstance:browser,
          frame:second * 30, imageFormat:'jpeg', scale:.5,
          output:join(stills, String(second).padStart(3,'0') + '.jpg'),
        })
      }
    } else {
      console.log('Rendering a 5,250-frame picture master.')
      let progress = -1
      await renderMedia({
        serveUrl, composition, inputProps, puppeteerInstance:browser,
        codec:'h264', muted:true, outputLocation:output, pixelFormat:'yuv420p',
        concurrency:Number(process.env.REMOTION_CONCURRENCY || 5), offthreadVideoThreads:2,
        imageFormat:'jpeg', jpegQuality:89, crf:19, x264Preset:'ultrafast',
        onProgress:({progress:p})=>{
          const next=Math.floor(p*20)*5
          if (next > progress) {
            progress=next
            console.log('Picture master: '+progress+'%')
          }
        },
      })
    }
  } finally {
    await browser.close({silent:true})
  }
  if (command === 'render') master()
}
