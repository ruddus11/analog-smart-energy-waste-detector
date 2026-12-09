(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const ko = {
    back:'실시간 · 데모', mode:'저장된 센서 기록', title:'ThingSpeak 기록 재생', prompt:'ThingSpeak 전체 채널 CSV를 선택하세요.',
    upload:'CSV 열기', records:'기록 수', coverage:'관측 시간 합계', temp:'전체 평균 온도', unknown:'PC별 ON 시간 · kWh · 요금: 산출 불가',
    why:'field4 단위와 PC별 상태·수업 종료 시각을 확인할 수 없습니다. 전력 계산과 알림에는 사용하지 않습니다.',
    date:'기록일 (KST)', tempChart:'온도 (°C)', lightChart:'PC LED 센서 (ADC)', soundChart:'소리 센서 (ADC)',
    foot:'관측 시간은 PC 가동시간이 아닙니다. 60초 초과 공백은 연결하지 않습니다. CSV는 브라우저 안에서만 읽습니다.',
    error:'이 파일을 읽을 수 없습니다. 전체 채널 CSV 형식을 확인하세요.', none:'유효한 값 없음'
  };
  const en = {
    back:'Live / Demo', mode:'RECORDED DATA', title:'ThingSpeak data replay', prompt:'Select a full-channel ThingSpeak CSV export.',
    upload:'Open CSV', records:'Records', coverage:'Observed time', temp:'Mean temperature', unknown:'Per-PC ON time, kWh and cost: unavailable',
    why:'The export does not verify the field4 unit, the PC states or class end times. It is not used for power calculations or alerts.',
    date:'Recorded date (KST)',tempChart:'Temperature (°C)',lightChart:'PC LED sensor (ADC)',soundChart:'Sound sensor (ADC)',
    foot:'Observed time is not PC uptime. Gaps over 60 s are not joined. The CSV is read within this browser.',
    error:'Could not read the file. Use a full-channel ThingSpeak CSV export.', none:'No valid readings'
  };
  const count = n => n.toLocaleString('en-US');
  let lang = new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'ko';
  let input=null, name='', error=false, generation=0;
  const dict = () => lang==='en'?en:ko;
  const fmtTime = t => ReplayData.kst(t).slice(11,19);
  function duration(ms) {
    const s=Math.floor(ms/1000), h=Math.floor(s/3600), m=Math.floor(s/60)%60;
    return lang==='en'?`${h} h ${m} m ${s%60} s`:`${h}시간 ${m}분 ${s%60}초`;
  }
  function localize() {
    document.documentElement.lang=lang;
    document.documentElement.dataset.lang=lang;
    document.querySelectorAll('[data-label]').forEach(e=>e.textContent=dict()[e.dataset.label]);
    $('lang').textContent=lang==='en'?'한국어':'EN';
    render();
  }
  const add=(parent, tag, attr={}, content) => {
    const e=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for (const [k,v] of Object.entries(attr)) e.setAttribute(k,v);
    if (content!=null) e.textContent=content;
    parent.append(e);
    return e;
  };
  function chart(container, rows, key, label, color, range) {
    const box=$(container);box.replaceChildren();
    const ys=rows.map(x=>x[key]).filter(x=>x!==null);
    if (!ys.length) { box.textContent=dict().none; return; }
    const [low,high]=range || ys.reduce(([lo,hi], v)=>[Math.min(lo,v-.03),Math.max(hi,v+.03)],[Infinity,-Infinity]);
    const s=add(box,'svg',{viewBox:'0 0 370 158',role:'img','aria-label':label});
    const from=rows[0].t, to=rows.at(-1).t;
    const x=t=>47+307*(t-from)/Math.max(1,to-from);
    const y=v=>119-100*(v-low)/(high-low);
    for(let i=0;i<=2;i++) {
      const v=low+(high-low)*i/2;
      add(s,'line',{x1:47,x2:354,y1:y(v),y2:y(v),stroke:'#dbe4eb'});
      add(s,'text',{x:40,y:y(v)+4,'text-anchor':'end',fill:'#475569','font-size':11},range?Math.round(v):v.toFixed(2));
    }
    const ticks=from===to?[from]:[from,(from+to)/2,to];
    ticks.forEach((t,i)=>add(s,'text',{x:x(t),y:143,'text-anchor':i===0?'start':i===ticks.length-1?'end':'middle',fill:'#475569','font-size':11},fmtTime(t).slice(0,5)));
    let d='', prev=null, segment=null;
    const dots=[];
    for(const r of rows) {
      if(r[key]===null) {prev=null;segment=null;continue;}
      if(!prev || r.t-prev.t>ReplayData.gapMs) {segment={r,n:1};dots.push(segment);d+=`M${x(r.t).toFixed(2)},${y(r[key]).toFixed(2)} `;}
      else {segment.n++;d+=`L${x(r.t).toFixed(2)},${y(r[key]).toFixed(2)} `;}
      prev=r;
    }
    add(s,'path',{d,fill:'none',stroke:color,'stroke-width':1.6,'stroke-linejoin':'round'});
    dots.filter(v=>v.n===1).forEach(({r})=>add(s,'circle',{cx:x(r.t),cy:y(r[key]),r:2,fill:color}));
  }
  function render() {
    $('output').hidden=!input;
    if(!input) { $('status').textContent=error?dict().error:dict().prompt;return;}
    const days=[...input.days.keys()];
    $('status').textContent=`${name} · ${days[0]} ~ ${days.at(-1)}` + (input.skipped ? (lang==='en'?` · ${input.skipped} rows skipped`:` · ${input.skipped}행 제외`) : '');
    $('records').textContent=count(input.rows.length)+(lang==='en'?'':'건');
    $('coverage').textContent=duration(input.observedMs);
    $('temp').textContent=input.mean===null?'—':`${input.mean.toFixed(2)} °C`;
    const previous=$('day').value;
    $('day').replaceChildren(...days.map(d=>new Option(d,d)));
    $('day').value=days.includes(previous)?previous:days.at(-1);
    drawDay();
  }
  function drawDay() {
    const rows=input.days.get($('day').value);
    $('window').textContent=`${fmtTime(rows[0].t)} ~ ${fmtTime(rows.at(-1).t)} · ${count(rows.length)}${lang==='en'?' records':'건'}`;
    chart('tempChart',rows,'temp',dict().tempChart,'#036b69');
    chart('lightChart',rows,'light',dict().lightChart,'#315d98',[0,4095]);
    chart('soundChart',rows,'sound',dict().soundChart,'#a05223',[0,4095]);
  }
  $('day').addEventListener('change',drawDay);
  $('lang').addEventListener('click',()=>{lang=lang==='en'?'ko':'en';localize();});
  $('file').addEventListener('change',async e=>{
    const file=e.target.files[0];
    if(!file)return;
    const run=++generation;
    try {
      if(file.size>4*1024*1024)throw new Error('size');
      const parsed=ReplayData.parse(await file.text());
      if(run!==generation)return;
      input=parsed;name=file.name;error=false;
    } catch {
      if(run!==generation)return;
      input=null;name='';error=true;
    }
    e.target.value='';
    render();
  });
  localize();
})();
