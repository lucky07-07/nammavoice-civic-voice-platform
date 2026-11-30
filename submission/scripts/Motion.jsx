import React from 'react'
import {
  AbsoluteFill, Composition, Easing, Img, OffthreadVideo, Sequence,
  interpolate, registerRoot, staticFile, useCurrentFrame,
} from 'remotion'

const FPS = 30
const cream = '#f6f2e7'
const paper = '#eae4d4'
const ink = '#23281f'
const forest = '#20382c'
const moss = '#b9cbaa'
const clay = '#b2543a'
const paleClay = '#e7a387'
const serif = 'Georgia, Cambria, serif'
const sans = 'Segoe UI, Arial, sans-serif'
const mono = 'Consolas, monospace'
const full = {position:'absolute', inset:0}
const clamp = {extrapolateLeft:'clamp', extrapolateRight:'clamp'}
const ease = Easing.bezier(.22,.68,.28,1)
const ramp = (n,a,b) => interpolate(n,[a,b],[0,1],{...clamp,easing:ease})
const centered = { ...full, display:'flex', alignItems:'center', justifyContent:'center' }

function Mark({size=85, color='currentColor'}) {
  return <svg viewBox="0 0 100 100" width={size} height={size} fill="none" aria-label="NammaVoice waveform mark">
    <circle cx="50" cy="50" r="44" stroke={color} strokeWidth="2"/>
    <path d="M23 52h12l8-19 11 34 8-21 5 6h10" stroke={color} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
}

function Frame({children,dark=false}) {
  const frame = useCurrentFrame()
  return <AbsoluteFill style={{background:dark?forest:cream,color:dark?cream:ink,fontFamily:sans}}>
    <AbsoluteFill style={{background:dark
      ?'radial-gradient(ellipse at 75% 50%, #435844 0%, #20382c 45%, #14281f 100%)'
      :'radial-gradient(ellipse at 78% 45%, #f9f5eb 0%, #f6f2e7 50%, #e8e1ce 100%)'}}/>
    {children}
    <div style={{...full,pointerEvents:'none',opacity:dark?.20:.14,mixBlendMode:'soft-light',backgroundImage:"url('"+staticFile('texture.png')+"')",backgroundSize:'320px 320px'}}/>
    <div style={{...full, background:dark?forest:cream,opacity:1-ramp(frame,0,13),pointerEvents:'none'}}/>
  </AbsoluteFill>
}
function Label({children, dark=false, style={}}) {
  return <div style={{fontFamily:mono,fontSize:22,letterSpacing:'.17em',textTransform:'uppercase',color:dark?moss:forest,...style}}>{children}</div>
}
function Rule({dark=false, width=78}) {
  return <div style={{height:2,width,background:dark?paleClay:clay,marginBottom:27}}/>
}
function Title({lines, size=106, delay=0, lineHeight=1.01, accent, style={}}) {
  const frame = useCurrentFrame()
  return <div style={{fontFamily:serif,fontSize:size,lineHeight,letterSpacing:'-.065em',...style}}>
    {lines.map((line,i) => {
      const p=ramp(frame,delay+7*i,delay+7*i+28)
      return <div key={line} style={{padding:'0 22px .095em 0',marginBottom:'-.095em',overflow:'hidden'}}>
        <div style={{color:i===lines.length-1?accent:undefined,transform:'translateY('+(1-p)*101+'%)',opacity:p}}>{line}</div>
      </div>
    })}
  </div>
}
function SmallText({children,dark=false, delay=26, style={}}) {
  const f=useCurrentFrame(), p=ramp(f,delay,delay+25)
  return <div style={{fontSize:29,lineHeight:1.4,color:dark?'#dfebd5':'#3e5344',opacity:p,transform:'translateY('+(1-p)*20+'px)',...style}}>{children}</div>
}
function MapArt({dark=false, dedup=false, style={}}) {
  const frame=useCurrentFrame()
  const p=ramp(frame,8,110)
  const points=[[733,494],[775,516],[507,229],[1061,305],[447,567],[1292,697],[1048,827],[291,376]]
  return <svg viewBox="0 0 1500 960" style={{width:'100%',height:'100%',...style}} aria-hidden="true">
    <defs>
      <pattern id="city-grid" width="42" height="42" patternUnits="userSpaceOnUse">
        <path d="M42 0H0v42" stroke={dark?'#71836e':'#b7b7a2'} strokeWidth=".9" fill="none" opacity=".32"/>
      </pattern>
      <radialGradient id="city-vignette"><stop offset="42%" stopColor="white"/><stop offset="97%" stopColor="black"/></radialGradient>
      <mask id="city-mask"><rect width="1500" height="960" fill="url(#city-vignette)"/></mask>
    </defs>
    <g mask="url(#city-mask)">
      <rect width="1500" height="960" fill="url(#city-grid)"/>
      <g fill="none" stroke={dark?'#a7b99b':'#657858'} opacity={dark?.55:.37}>
        {Array.from({length:22},(_,i)=>{
          const y=i*54-150
          return <path key={'r'+i} d={'M-100 '+y+' L320 '+(y+160)+' Q475 '+(y+230)+' 620 '+(y+188)+' L910 '+(y-17)+' Q1060 '+(y-110)+' 1204 '+(y-17)+' L1600 '+(y+215)} strokeWidth={i%5===0?4:1.5}/>
        })}
        {Array.from({length:23},(_,i)=>{
          const x=i*65-290
          return <path key={'c'+i} d={'M'+x+' -90 L'+(x+380)+' 303 Q'+(x+451)+' 389 '+(x+389)+' 461 L'+(x+225)+' 799 Q'+(x+165)+' 931 '+(x+455)+' 1112'} strokeWidth={i%5===0?4.5:1.4}/>
        })}
        <path d="M-80 876Q440 910 600 660L753 510 943 224Q1160 50 1452 48M210 566Q716 293 1330 597" stroke={dark?'#dddec5':'#708664'} strokeWidth="6"/>
      </g>
    </g>
    {points.slice(0,dedup?2:points.length).map(([x,y],i)=>{
      const q=ramp(frame,12+i*13,49+i*13)
      const r=(frame/2+i*11)%52
      return <g key={x} opacity={q}>
        <circle cx={x} cy={y} r={9+r} fill="none" stroke={dark?paleClay:clay} opacity={(1-r/52)*.55} strokeWidth="2"/>
        <circle cx={x} cy={y} r={7} fill={dark?paleClay:clay}/>
        <circle cx={x} cy={y} r="12" fill="none" stroke={dark?cream:forest} opacity=".55"/>
      </g>
    })}
    {dedup&&<g opacity={p}>
      <circle cx="754" cy="505" r={48+72*p} fill={dark?'#d7a16822':'#a54c3720'} stroke={dark?paleClay:clay} strokeWidth="3" strokeDasharray="10 8"/>
      <path d="M754 505H911L949 470H1050" fill="none" stroke={dark?paleClay:clay} strokeWidth="2"/>
      <text x="969" y="452" fill={dark?cream:forest} fontSize="30" fontFamily={mono}>30 m radius</text>
    </g>}
  </svg>
}
function Scope({color=moss, height=250, style={}}) {
  const f=useCurrentFrame()
  return <svg viewBox="0 0 1100 240" style={{height,...style}} fill="none" aria-hidden="true">
    <path d="M0 120h1100" stroke={color} strokeOpacity=".36"/>
    {Array.from({length:120},(_,i)=>{
      const envelop = Math.sin(i/119*Math.PI)**2
      const a=4+envelop*(8+72*Math.abs(Math.sin(i*.23-f*.084)*Math.cos(i*.70+f*.045)))
      return <path key={i} d={'M'+(i*9.2)+' '+(120-a)+'v'+2*a} stroke={color} strokeOpacity={.24+.76*envelop} strokeWidth="2.25" strokeLinecap="round"/>
    })}
  </svg>
}
function Intro({part}) {
  const frame=useCurrentFrame()
  const cfg=[
    {lines:['A pothole.','A light gone out.'],detail:'You know exactly where it is.',label:'Bengaluru',dark:true},
    {lines:['What do you type?','Who do you tell?'],detail:'A familiar street can be hard to describe in a form.',label:'The problem',dark:true},
    {lines:['The language','of the street.'],detail:'People report what they see in the words they already use.',label:'Language is part of the report',dark:false},
  ][part]
  return <Frame dark={cfg.dark}>
    {part!==2&&<div style={{position:'absolute',top:-60,left:525,width:1590,height:1210,opacity:part===0?.92:.48,transform:'translateX('+(-frame*.1)+'px) scale('+(1+frame*.00045)+')'}}><MapArt dark/></div>}
    {part===1&&<div style={{position:'absolute',left:1055,top:347,padding:'58px 68px',border:'1px solid #95ad8466',background:'#20382caa',transform:'rotate(-5deg) translateY('+(1-ramp(frame,18,55))*70+'px)',opacity:ramp(frame,18,55),width:655}}>
      {['Choose a department','Describe the incident','Enter the location'].map((m,i)=><div key={m} style={{fontFamily:mono,fontSize:23,color:moss,paddingBottom:24,marginBottom:25,borderBottom:'1px solid #8fa98188',opacity:.72+i*.12}}>{m}</div>)}
    </div>}
    {part===2&&<Scope color={clay} height={360} style={{position:'absolute',left:850,top:333,opacity:.8}}/>}
    <div style={{position:'absolute',left:138,top:299}}>
      <Rule dark={cfg.dark}/><Label dark={cfg.dark}>{cfg.label}</Label>
      <Title lines={cfg.lines} delay={8} size={part===1?91:111} accent={cfg.dark?moss:forest} style={{marginTop:26}}/>
      <SmallText dark={cfg.dark} style={{marginTop:40}}>{cfg.detail}</SmallText>
    </div>
  </Frame>
}
function Reveal({closing=false}) {
  const f=useCurrentFrame(), p=ramp(f,3,46)
  return <Frame dark>
    <div style={{...centered,opacity:closing?.25:.43,transform:'scale('+(1+f*.00012)+')'}}><MapArt dark/></div>
    <div style={{...centered,alignItems:'center',flexDirection:'column',textAlign:'center'}}>
      <div style={{color:moss,marginBottom:35,opacity:p,transform:'scale('+(.69+.31*p)+') rotate('+(1-p)*-20+'deg)'}}><Mark size={closing?110:132}/></div>
      <Title lines={['NammaVoice']} size={closing?133:163} delay={14} style={{letterSpacing:'-.085em',marginLeft:18}}/>
      <SmallText dark delay={39} style={{fontSize:39,marginTop:32,letterSpacing:'.01em'}}>A city that listens.</SmallText>
      {closing&&<div style={{marginTop:65,opacity:ramp(f,55,81),textAlign:'center'}}>
        <Label dark style={{fontSize:25,marginBottom:22,letterSpacing:'.03em'}}>nammavoice-bengaluru.vercel.app</Label>
        <Label dark style={{fontSize:20,letterSpacing:'.02em',color:'#d9e7ce'}}>github.com/lucky07-07/nammavoice-civic-voice-platform</Label>
      </div>}
      {!closing&&<div style={{marginTop:68,opacity:ramp(f,65,94)}}><Label dark>Bengaluru · Civic reporting</Label></div>}
    </div>
  </Frame>
}
function Regional({language}) {
  const frame=useCurrentFrame()
  return <Frame dark>
    <div style={{position:'absolute',left:132,top:209}}><Rule dark/><Label dark>{language}</Label><Title lines={['Listen to a','practice report.']} delay={8} size={99} accent={moss} style={{marginTop:26}}/></div>
    <Scope color={paleClay} height={394} style={{position:'absolute',left:475,top:535,opacity:ramp(frame,10,50)}}/>
  </Frame>
}
function Clip({data, frames}) {
  const f=useCurrentFrame()
  if(!data) return null
  if(data.clip && f < frames) return <OffthreadVideo src={staticFile(data.clip)} muted style={{width:'100%',height:'100%',objectFit:'contain'}}/>
  return <Img src={staticFile(data.still)} style={{width:'100%',height:'100%',objectFit:'contain'}}/>
}
const captureLabels={
  report:{label:'Report',lines:['Voice to','civic ticket.'],detail:'The report keeps the place the citizen spoke and assigns a tracking number.'},
  duplicates:{label:'Duplicate review',lines:['One issue.','Two reports.'],detail:'The desk suggests a group. A person can confirm it.'},
  tracker:{label:'Voice tracker',lines:['Find the','latest status.'],detail:'The ticket number opens a written status. A browser voice can read it aloud.'},
  desk:{label:'Civic desk',lines:['See the','work ahead.'],detail:'Filter the queue and review located reports on the map.'},
}
function Footage({type, data, reportMode}) {
  const f=useCurrentFrame(), q=ramp(f,0,38)
  const cfg=captureLabels[type]
  const reportDetail=reportMode==='bodhan'?cfg.detail:'The typed fallback turns the transcript into a ticket with a tracking number.'
  const clipStyle={position:'absolute',left:591,top:155,width:1222,height:775,transform:'translateY('+((1-q)*34+3*Math.sin(f/105))+'px) scale('+(.96+.04*q)+')',opacity:q}
  return <Frame>
    <div style={{...full,opacity:.18,transform:'translateX(450px) scale(1.2)'}}><MapArt/></div>
    <div style={{position:'absolute',left:126,top:325,width:448}}>
      <Rule/><Label>{cfg.label}</Label><Title lines={cfg.lines} size={type==='tracker'?72:77} delay={9} accent={forest} style={{marginTop:27}}/>
      <SmallText style={{width:410,marginTop:34}}>{type==='report'?reportDetail:cfg.detail}</SmallText>
    </div>
    <div style={{...clipStyle}}>
      <div style={{display:'flex',alignItems:'center',height:56,paddingLeft:29,background:'#ece5d5',border:'1px solid #c0b69a',borderRadius:'14px 14px 0 0',fontFamily:mono,color:'#425448',fontSize:17,letterSpacing:'.07em'}}>
        <span style={{background:clay,width:9,height:9,borderRadius:'50%',marginRight:14}}/>
        CAPTURED FROM NAMMAVOICE · {type==='duplicates'?'SEEDED DEMO REPORTS':'LOCAL DEMO'}
      </div>
      <div style={{height:687,background:'#f6f2e7',border:'1px solid #c0b69a',borderTop:0,boxShadow:'0 32px 65px #14281f36',borderRadius:'0 0 14px 14px',overflow:'hidden',display:'grid',placeItems:'center'}}>
        <Clip data={data} frames={data?.frames??0}/>
      </div>
    </div>
  </Frame>
}
function DuplicateGraphic() {
  const f=useCurrentFrame()
  return <Frame dark>
    <div style={{position:'absolute',left:500,top:3,width:1570,height:1000,transform:'scale('+(1+f*.0002)+')'}}><MapArt dark dedup/></div>
    <div style={{position:'absolute',left:125,top:333,width:700}}>
      <Rule dark/><Label dark>How duplicates are found</Label>
      <Title lines={['Same category.','Within 30 metres.']} size={85} delay={9} accent={moss} style={{marginTop:27}}/>
      <SmallText dark style={{width:538,marginTop:36}}>A proposed match keeps each citizen’s own ticket.</SmallText>
    </div>
  </Frame>
}
const tech=[
  ['Speech','Bodhan Indic Transcribe and Speak','Browser speech where supported, with text input and written status.'],
  ['Ticket logic','Gemma 4 through OpenRouter','A deterministic classifier continues without the model.'],
  ['Civic tools & data','MCP tools in FastAPI','SQLite for the local demo. PostgreSQL and PostGIS for durable deployments.'],
]
function Technology() {
  const f=useCurrentFrame()
  return <Frame>
    <div style={{position:'absolute',left:135,top:150}}>
      <Rule/><Label>Technology and fallbacks</Label>
      <Title lines={['Designed to keep working.']} size={96} delay={8} style={{marginTop:22}}/>
    </div>
    <div style={{position:'absolute',left:139,top:439,right:136,borderTop:'1px solid #9a9b7d'}}>
      {tech.map(([a,b,c],i)=>{
        const p=ramp(f,23+47*i,55+47*i)
        return <div key={a} style={{height:131,display:'grid',gridTemplateColumns:'330px 640px auto',alignItems:'center',borderBottom:'1px solid #9a9b7d',opacity:p,transform:'translateX('+(1-p)*50+'px)'}}>
          <Label style={{fontSize:21,color:clay}}>{a}</Label>
          <div style={{fontFamily:serif,fontSize:37,letterSpacing:'-.04em'}}>{b}</div>
          <div style={{fontSize:23,lineHeight:1.38,color:forest}}>{c}</div>
        </div>
      })}
    </div>
  </Frame>
}
function Vision() {
  const f=useCurrentFrame()
  return <Frame dark>
    <div style={{position:'absolute',left:604,top:15,width:1478,height:1020,opacity:.74,transform:'scale('+(1+f*.0003)+')'}}><MapArt dark/></div>
    <div style={{position:'absolute',top:290,left:132}}>
      <Rule dark/><Label dark>Proposed Bengaluru pilot</Label>
      <Title lines={['A clearer way','to be heard.']} size={110} delay={7} accent={moss} style={{marginTop:25}}/>
      <SmallText dark style={{width:625,marginTop:39}}>Residents, resident welfare associations, and civic organisations.</SmallText>
    </div>
    <div style={{position:'absolute',left:136,top:843,opacity:ramp(f,200,244),color:moss,fontSize:24}}>NammaVoice uses a simulated administrative bridge.</div>
  </Frame>
}
function Film({assets={},language='Regional-language sample',reportMode='typed'}) {
  const beats=[
    [0,8,<Intro part={0}/>],[8,16,<Intro part={1}/>],[16,25,<Intro part={2}/>],[25,40,<Reveal/>],
    [40,49,<Regional language={language}/>],[49,75,<Footage type="report" data={assets.report} reportMode={reportMode}/>],
    [75,84,<DuplicateGraphic/>],[84,100,<Footage type="duplicates" data={assets.duplicates}/>],
    [100,112,<Footage type="tracker" data={assets.tracker}/>],[112,125,<Footage type="desk" data={assets.desk}/>],
    [125,145,<Technology/>],[145,165,<Vision/>],[165,175,<Reveal closing/>],
  ]
  return <AbsoluteFill>{beats.map(([start,end,element])=><Sequence name={String(start)} key={start} from={start*FPS} durationInFrames={(end-start)*FPS}>{element}</Sequence>)}</AbsoluteFill>
}
function Thumbnail() {
  const f=useCurrentFrame()
  return <Frame dark>
    <div style={{position:'absolute',left:680,top:-30,width:1460,height:1100}}><MapArt dark/></div>
    <div style={{position:'absolute',left:127,top:167}}>
      <div style={{marginBottom:38,color:moss,opacity:ramp(f,0,22)}}><Mark size={106}/></div>
      <Title lines={['NammaVoice']} size={166}/>
      <Title lines={['A city that listens.']} size={74} accent={moss} style={{marginTop:25}}/>
      <div style={{marginTop:82}}><Rule dark/><Label dark>Voice-first civic reporting for Bengaluru</Label></div>
    </div>
    <Scope color={paleClay} height={214} style={{position:'absolute',left:960,top:659}}/>
  </Frame>
}
function Root() {
  return <>
    <Composition id="NammaVoiceLaunch" component={Film} durationInFrames={175*FPS} fps={FPS} width={1920} height={1080} defaultProps={{assets:{},language:'Regional-language sample',reportMode:'typed'}}/>
    <Composition id="NammaVoiceThumbnail" component={Thumbnail} durationInFrames={90} fps={FPS} width={1920} height={1080}/>
  </>
}
registerRoot(Root)
