/* Team Analog · Room 304 Energy Waste Monitor
 * Zero-build static dashboard. Reads ThingSpeak channel "Analog" (fields 1-4)
 * or a synthetic Demo series. No keys or tokens live in this file.
 *
 * Language: every string this script writes comes from I18N below. Each label
 * gets a Korean and an English span; html[data-lang] (both | en | ko) and CSS
 * decide which ones show, so switching language never re-renders the page.
 */
(() => {
  'use strict';

  // ---------- Constants ----------
  const STORAGE_KEY = 'analog-dashboard-settings';
  const LANGS = ['both', 'en', 'ko'];
  const DEFAULTS = Object.freeze({
    channelId: '',
    readKey: '',
    pollSec: 20,
    threshold: 300,
    hysteresis: 50,
    estWatts: 65,
    rate: 110.8,       // KEPCO educational (Gap) low-voltage winter energy charge, KRW/kWh (editable)
    costOffBelow: 2000, // cost summary only: LDR below this = OFF (live PC state keeps threshold/hysteresis)
    classStart: '09:00',
    classEnd: '18:00',
    mode: null,        // 'live' | 'demo' | null (null = decide from channelId)
    count: 60,
    lang: 'both',      // 'both' | 'en' | 'ko'
  });
  const SOUND_ACTIVE = 400;   // p2p ADC above this reads as "Active"
  const SAMPLE_MS = 20000;    // firmware upload interval
  const STORE_CAP = 600;
  const ALERT_FRESH_MS = 10 * 60 * 1000; // live Telegram alert only for a sample this recent
  const ALERT_API = '/api/telegram-alert';
  const ALERT_STATUS_API = '/api/telegram-status'; // status only, never sends
  const MAX_GAP_MS = 5 * 60 * 1000; // an upload hole longer than this ends the ON/OFF stretch (same value as cost-summary.js)
  const HEARTBEAT_MS = 5 * 60 * 1000; // event log "still on/off" entry, one per bucket of data time
  const SIM_HOUR = 20, SIM_MIN = 30; // "now" while Simulate after-hours is on
  const SIM_CLOCK = `${String(SIM_HOUR).padStart(2, '0')}:${String(SIM_MIN).padStart(2, '0')}`;
  const EVENT_CODE = { on: 'pc_on', off: 'pc_off', stillOn: 'pc_still_on', stillOff: 'pc_still_off', missing: 'missing_temperature', alert: 'after_hours_alert', simAlert: 'after_hours_alert_simulated' };

  const COLORS = {
    ink: '#1e293b',
    inkSoft: '#94a3b8',
    ok: '#10b981',
    est: '#b45309',
    grid: 'rgba(15, 23, 42, 0.06)',
    axis: 'rgba(15, 23, 42, 0.10)',
    tick: '#64748b',
  };
  const MONO = '"IBM Plex Mono", ui-monospace, Menlo, monospace';

  const $ = (id) => document.getElementById(id);

  // ---------- Strings ----------
  // Values are strings or functions of a params object. A param may itself be a
  // function of the language (see lazy() and durOf()), so nested phrases translate too.
  // Numbers, units and codes (ON/OFF, W, °C, ADC, KRW, KST, field1-4, entry #) stay as they are.
  const I18N = {
    ko: {
      'doc.title': 'Team Analog · 304호 에너지 낭비 모니터',
      'doc.sub': '304호 에너지 낭비 모니터',

      'dur.under1': '1분 미만',
      'dur.min': ({ m }) => `${m}분`,
      'dur.hm': ({ h, m }) => `${h}시간 ${m}분`,
      'ago.now': '방금',
      'ago.sec': ({ n }) => `${n}초 전`,
      'ago.min': ({ n }) => `${n}분 전`,
      'ago.long': ({ d }) => `${d} 전`,
      'ref.sample': '샘플',
      'count.samples': ({ n }) => `샘플 ${n}개`,
      'count.none': '샘플 없음',

      'status.demo': ({ sec }) => `데모 데이터 · 2026년 11월 17일 304호 실측값을 바탕으로 만든 합성 시계열 · ${sec}초마다 새 샘플`,
      'status.connecting': ({ ch }) => `ThingSpeak 채널 ${ch}에 연결하는 중`,
      'status.error': ({ ch, why }) => `ThingSpeak 채널 ${ch} 불러오기 실패 · ${why}`,
      'status.since': ({ t }) => ` · 마지막 데이터 ${t} KST`,
      'status.empty': ({ ch }) => `ThingSpeak 채널 ${ch}에 아직 데이터가 없습니다 · ESP32 업로드를 기다리는 중`,
      'status.ok': ({ ch, sec }) => `실시간 · ThingSpeak 채널 ${ch} · ${sec}초마다 조회`,
      'status.stale': ({ ch, d }) => `실시간 · 채널 ${ch} · 마지막 업로드 ${d} 전 · ESP32를 확인하세요`,
      'status.sim': ({ clock }) => ` · 수업 외 시간 시연 중 (시계 ${clock} 기준)`,
      'status.stale.demo': ({ d }) => `데모 · 마지막 업로드 ${d} 전 · ESP32를 확인하세요`,
      'al.active': '진행중',
      'al.done': '해제',
      'al.kind.waste': '수업 시간 외 PC 켜짐',
      'al.kind.temp': '실내 온도 24 °C 이상',
      'al.kind.stale': '업로드 중단',
      'al.tg': '텔레그램 1회',
      'al.empty': '진행 중인 경보 없음',
      'tl.class': ({ win }) => `수업 시간 ${win} KST`,
      'tl.period': ({ n }) => `${n}교시`,
      'err.channel': ({ code }) => `HTTP ${code} · 채널 ID를 확인하고, 비공개 채널이면 읽기 API 키를 넣으세요`,
      'err.server': ({ code }) => `HTTP ${code} · ThingSpeak 응답이 정상이 아닙니다`,
      'err.format': '채널이 없거나 비공개입니다 · 설정에서 읽기 API 키를 넣으세요',
      'err.network': '네트워크 오류로 ThingSpeak에 연결할 수 없습니다',
      'err.other': ({ msg }) => msg,

      'updated': ({ time, ago, entry }) => `갱신 ${time} KST · ${ago} · ${entry}`,
      'updated.wait': '데이터 대기 중',

      'judge.wait.k': '대기',
      'judge.wait.t': '첫 샘플을 기다리는 중입니다',
      'judge.waste.k': '확인 필요',
      'judge.waste.t': ({ w, src, krw }) => `수업 시간 외에도 PC가 켜져 있습니다 · ${src} ${w} · ${krw} KRW/h`,
      'judge.class.k': '정상',
      'judge.class.t': '수업 중이라 PC가 켜져 있는 것은 정상입니다',
      'judge.off.k': '이상 없음',
      'judge.off.t': 'PC가 꺼져 있어 낭비되는 전력이 없습니다',
      'judge.stale.k': '업로드 끊김',
      'judge.stale.t': '데이터가 끊겨 PC를 OFF로 표시합니다',
      'judge.meta': ({ win }) => `304호 · 수업 시간 ${win} · 20초 간격`,
      'src.est': '추정',
      'src.measured': '실측',

      'alert.text.sim': '컴퓨터가 오랫동안 켜져 있어서 에너지를 낭비하고 있습니다.',
      'alert.text.now': '컴퓨터가 오랫동안 켜져 있어서 에너지를 낭비하고 있습니다.',
      'tempwarn.title': () => '온도 경고',
      'tempwarn.text': () => '현재 온도가 24°C 이상입니다',
      'alert.until': ({ t }) => `${t}까지 켜 두면`,
      'tg.note.display': () => '화면 표시만',
      'tg.note.sending': () => '텔레그램 전송 중',
      'tg.note.sent': () => '텔레그램 전송 요청됨',
      'tg.note.off': () => '봇 미연결',
      'tg.note.failed': () => '텔레그램 전송 실패',
      'tg.manual': () => '수동 전송',
      'tgc.cfg': ({ s }) => `봇 연결: ${s}`,
      'tgc.cfg.yes': '설정됨',
      'tgc.cfg.no': '안 됨',
      'tgc.cfg.unknown': '확인 중',
      'tgc.cfg.unreachable': '확인 불가',
      'tgc.preview': '컴퓨터가 오랫동안 켜져 있어서 에너지를 낭비하고 있습니다.',
      'tgc.preview.none': '미리보기: PC가 꺼져 있어 안내 없음',
      'tgc.last': ({ s }) => `마지막 전송: ${s}`,
      'tgc.last.none': '시도 없음',
      'tgc.rule': '수업 시간에는 보내지 않습니다',

      'cost.meta': ({ n }) => `불러온 샘플 ${n}개 기준`,
      'cost.src.measured': '측정 (field4)',
      'cost.src.estimate': '추정 (field4 없음)',
      'cost.src.mixed': '측정+추정 혼합',
      'cost.src.none': '켜짐 구간 없음',
      'cost.settings': ({ end, w, rate }) => `적용 설정: 수업 종료 ${end} · PC 전력 가정 ${w} W (field4가 있으면 측정값 우선) · ${rate} KRW/kWh`,
      'cost.rule': ({ off, gaps }) => `이 요약만의 ON/OFF 규칙: LDR ${off} 미만이면 OFF, 그 이상이면 ON, 히스테리시스 없음. 위쪽 PC 상태·차트·이벤트 로그는 펌웨어 규칙(300 ± 50)을 그대로 씁니다.${gaps ? ` 5분 넘게 비어 있는 구간 ${gaps}곳은 요금에서 제외했습니다.` : ''}`,
      'cost.ruleHint': ({ off }) => `이 요약에서만 LDR ${off} 미만이면 OFF, 이상이면 ON (히스테리시스 없음). 위 LDR 임계값 300 ± 50은 PC 상태·차트·로그에 계속 쓰입니다.`,
      'kpi.none': '샘플 없음',
      'kpi.wait': '데이터 대기 중',
      'pc.stale': '업로드 중단 · 상태 확인 불가',
      'pcf.on': ({ d }) => `켜진 지 ${d}`,
      'pcf.on.min': ({ d }) => `켜진 지 ${d} 이상`,
      'pcf.off': ({ d }) => `꺼진 지 ${d}`,
      'pcf.off.min': ({ d }) => `꺼진 지 ${d} 이상`,
      'pcf.stale': '(업로드 끊김)',
      'pc.on': ({ d }) => `켜진 지 ${d}`,
      'pc.on.min': ({ d }) => `켜진 지 ${d} 이상`,
      'pc.off': ({ d }) => `꺼진 지 ${d}`,
      'pc.off.min': ({ d }) => `꺼진 지 ${d} 이상`,
      'pc.simulated': ' · 시연',
      'pc.meta': ({ raw, t, h }) => `ADC ${raw} · 임계값 ${t} ± ${h}`,
      'pw.rate.on': ({ krw }) => `켜져 있는 동안 ${krw} KRW/h`,
      'pw.rate.off': '0.00 KRW/h · PC 꺼짐',
      'pw.note.real': '실측 · 전력 담당 팀원이 보낸 field4',
      'pw.note.est': ({ w, rate }) => `field4 비어 있음 · 유휴 ${w} W, ${rate} KRW/kWh로 추정`,
      'pw.note.off': '꺼져 있는 동안은 전력을 세지 않습니다',
      'tmp.latest': '최근 DS18B20 측정값',
      'tmp.missing': '최근 업로드에 온도 값이 없습니다',
      'tmp.range': ({ lo, hi }) => `범위 ${lo}–${hi} °C`,
      'tmp.norange': '표시 구간에 측정값 없음',
      'tmp.missingN': ({ n }) => ` · 누락 ${n}건`,
      'snd.quiet': '조용',
      'snd.active': '소리 있음',
      'snd.rule': ({ n }) => `${n} 넘으면 소리 있음`,
      'snd.meta': ({ peak, n }) => `구간 최고 ${peak} · ${n} 넘으면 소리 있음`,

      'tr.meta': '20초 간격 샘플',
      'tr.meta.win': ({ n, a, b }) => `20초 간격 · 최근 ${n}개 · ${a}–${b} KST`,
      'chart.empty': '아직 샘플이 없습니다',
      'chart.nolib': 'Chart.js를 불러오지 못해 차트를 그릴 수 없습니다',
      'chart.light': '조도',
      'chart.threshold': '임계값',
      'chart.temp': '온도',
      'chart.sound': '소리',
      'chart.active': '소리 있음 기준',
      'chart.measured': '실측',
      'chart.est': '추정',
      'chart.tapo': 'Tapo 기준',
      'tapo.loaded': ({ source, total, matches, invalid }) => `${source} · 유효 ${total}개 · 현재 구간 ${matches}개 일치 · 누락/오류 ${invalid}개`,
      'tapo.same': '기존 팀 채널이 아닌 별도 채널을 입력하세요.',
      'tapo.error': '불러오지 못했습니다. W 형식, 채널 ID, 읽기 키를 확인하세요.',
      'tapo.loading': '참고값을 읽는 중…',
      'tapo.help': '순간 전력(W) 전용 · 현재 구간 ±10초',
      'tapo.channel': '별도 채널',
      'tapo.csv': 'CSV',
      'tapo.latest': 'Tapo 기준',

      'ev.type.on': 'PC 켜짐',
      'ev.type.off': 'PC 꺼짐',
      'ev.type.missing': '온도 센서 없음',
      'ev.type.alert': '수업 시간 외 낭비 경보',
      'ev.on': ({ ldr, at, ref, sim }) => `LDR ${ldr}, ${at} 이상으로 올라감 · ${ref}${sim ? ' · 시연' : ''}`,
      'ev.off': ({ ldr, at, ref }) => `LDR ${ldr}, ${at} 이하로 내려감 · ${ref}`,
      'ev.stillOn': ({ ldr, ref }) => `PC ON 유지 · LDR ${ldr} · ${ref}`,
      'ev.stillOff': ({ ldr, ref }) => `PC OFF 유지 · LDR ${ldr} · ${ref}`,
      'ev.missing': ({ ref }) => `field1 비어 있음, DS18B20 미검출 · ${ref}`,
      'ev.alert': ({ at, win, w, est, krw }) => `${at}에 PC 켜짐 · 수업 시간 ${win} 밖 · ${w}${est ? ' 추정' : ''} · ${krw} KRW/h`,
      'ev.simAlert': ({ clock, w, est }) => `수업 외 시간 시연 (시계 ${clock}) · ${w}${est ? ' 추정' : ''} · 텔레그램은 화면 표시만`,
      'log.meta': ({ n, a }) => `이벤트 ${n}건 · 수업 외 경보 ${a}건`,

      'set.needCh': '실시간으로 바꾸려면 ThingSpeak 채널 ID를 넣으세요',
      'set.badCh': '채널 ID는 숫자만 넣습니다 (예: 1234567)',
      'set.badTime': '시각을 HH:MM으로 입력하세요',
      'cls.label': '수업 시간',
      'cls.start': '시작',
      'cls.end': '종료',
      'set.rule': ({ on, off }) => `${on} 이상이면 켜짐, ${off} 이하면 꺼짐, 그 사이는 이전 상태 유지`,

      // CSV comment line: no commas or quotes, so it stays one unquoted cell
      'csv.meta': ({ when, mode, start, end, t, h, w, rate }) => `# Team Analog · 304호 에너지 낭비 모니터 · 생성 ${when} KST · 모드 ${mode} · 20초 간격 샘플 · 수업 시간 ${start}-${end} · LDR 임계값 ${t} +/- ${h} · 추정 ${w} W · ${rate} KRW/kWh · watts_source는 field4가 있으면 field4 · 없으면 estimate · 온도 누락은 0이 아닌 빈칸`,
    },

    en: {
      'doc.title': 'Team Analog · Room 304 Energy Waste Monitor',
      'doc.sub': 'Room 304 Energy Waste Monitor',

      'dur.under1': 'under 1 min',
      'dur.min': ({ m }) => `${m} min`,
      'dur.hm': ({ h, m }) => `${h} h ${m} min`,
      'ago.now': 'just now',
      'ago.sec': ({ n }) => `${n} s ago`,
      'ago.min': ({ n }) => `${n} min ago`,
      'ago.long': ({ d }) => `${d} ago`,
      'ref.sample': 'sample',
      'count.samples': ({ n }) => `${n} samples`,
      'count.none': 'no samples',

      'status.demo': ({ sec }) => `Demo data · synthetic Room 304 series based on 17 Nov 2026 lab readings · new sample every ${sec} s`,
      'status.connecting': ({ ch }) => `Connecting to ThingSpeak channel ${ch}`,
      'status.error': ({ ch, why }) => `Could not load ThingSpeak channel ${ch} · ${why}`,
      'status.since': ({ t }) => ` · showing data up to ${t} KST`,
      'status.empty': ({ ch }) => `ThingSpeak channel ${ch} has no entries yet · waiting for the ESP32 to upload`,
      'status.ok': ({ ch, sec }) => `Live · ThingSpeak channel ${ch} · polling every ${sec} s`,
      'status.stale': ({ ch, d }) => `Live · channel ${ch} · latest upload ${d} ago · check the ESP32`,
      'status.sim': ({ clock }) => ` · after-hours simulated (clock treated as ${clock})`,
      'status.stale.demo': ({ d }) => `Demo · latest upload ${d} ago · check the ESP32`,
      'al.active': 'ACTIVE',
      'al.done': 'Cleared',
      'al.kind.waste': 'After-hours PC on',
      'al.kind.temp': 'Room temperature at or above 24 °C',
      'al.kind.stale': 'Uploads stopped',
      'al.tg': '1 Telegram',
      'al.empty': 'No active alerts',
      'tl.class': ({ win }) => `Class hours ${win} KST`,
      'tl.period': ({ n }) => `P${n}`,
      'err.channel': ({ code }) => `HTTP ${code} · check the Channel ID, or add a Read API key if the channel is private`,
      'err.server': ({ code }) => `HTTP ${code} · ThingSpeak is not responding normally`,
      'err.format': 'channel not found or private · add a Read API key in Settings',
      'err.network': 'network error, ThingSpeak unreachable',
      'err.other': ({ msg }) => msg,

      'updated': ({ time, ago, entry }) => `Updated ${time} KST · ${ago} · ${entry}`,
      'updated.wait': 'Waiting for data',

      'judge.wait.k': 'Stand by',
      'judge.wait.t': 'Waiting for the first sample',
      'judge.waste.k': 'Action needed',
      'judge.waste.t': ({ w, src, krw }) => `PC is on outside class hours · ${w} ${src} · ${krw} KRW/h`,
      'judge.class.k': 'OK',
      'judge.class.t': 'PC is on during class hours, which is expected',
      'judge.off.k': 'All clear',
      'judge.off.t': 'PC is off, no power wasted',
      'judge.stale.k': 'Uploads stopped',
      'judge.stale.t': 'Uploads stopped, so the PC is shown as OFF',
      'judge.meta': ({ win }) => `Room 304 · class hours ${win} · 20 s samples`,
      'src.est': 'estimated',
      'src.measured': 'measured',

      'alert.text.sim': 'The computer has been on for a long time and is wasting energy.',
      'alert.text.now': 'The computer has been on for a long time and is wasting energy.',
      'tempwarn.title': () => 'Temperature warning',
      'tempwarn.text': () => 'Current temperature is 24°C or higher',
      'alert.until': ({ t }) => `If left on until ${t}`,
      'tg.note.display': () => 'UI indicator only',
      'tg.note.sending': () => 'Sending to Telegram',
      'tg.note.sent': () => 'Telegram send requested',
      'tg.note.off': () => 'Bot not connected',
      'tg.note.failed': () => 'Telegram send failed',
      'tg.manual': () => 'Send manually',
      'tgc.cfg': ({ s }) => `Bot: ${s}`,
      'tgc.cfg.yes': 'Configured',
      'tgc.cfg.no': 'Not configured',
      'tgc.cfg.unknown': 'Checking',
      'tgc.cfg.unreachable': 'Unknown (unreachable)',
      'tgc.preview': 'The computer has been on for a long time and is wasting energy.',
      'tgc.preview.none': 'Preview: PC is off, no guidance',
      'tgc.last': ({ s }) => `Last send: ${s}`,
      'tgc.last.none': 'No attempt yet',
      'tgc.rule': 'Not sent during class hours',

      'cost.meta': ({ n }) => `Based on ${n} loaded samples`,
      'cost.src.measured': 'measured (field4)',
      'cost.src.estimate': 'estimate (no field4)',
      'cost.src.mixed': 'mixed measured + estimate',
      'cost.src.none': 'no ON time',
      'cost.settings': ({ end, w, rate }) => `Settings used: class end ${end} · PC watts assumption ${w} W (measured field4 wins when present) · ${rate} KRW/kWh`,
      'cost.rule': ({ off, gaps }) => `ON/OFF rule for this summary only: LDR below ${off} = OFF, otherwise ON, no hysteresis. PC status, charts and the event log above keep the firmware rule (300 +/- 50).${gaps ? ` ${gaps} gap${gaps === 1 ? '' : 's'} longer than 5 min excluded from cost.` : ''}`,
      'cost.ruleHint': ({ off }) => `Cost summary only: LDR below ${off} = OFF, otherwise ON (no hysteresis). The 300 +/- 50 rule above still drives PC status, charts and the log.`,
      'kpi.none': 'No samples yet',
      'kpi.wait': 'Waiting for data',
      'pc.stale': 'Uploads stopped · state unknown',
      'pcf.on': ({ d }) => `on for ${d}`,
      'pcf.on.min': ({ d }) => `on for at least ${d}`,
      'pcf.off': ({ d }) => `off for ${d}`,
      'pcf.off.min': ({ d }) => `off for at least ${d}`,
      'pcf.stale': '(uploads stopped)',
      'pc.on': ({ d }) => `ON for ${d}`,
      'pc.on.min': ({ d }) => `ON for at least ${d}`,
      'pc.off': ({ d }) => `OFF for ${d}`,
      'pc.off.min': ({ d }) => `OFF for at least ${d}`,
      'pc.simulated': ' · simulated',
      'pc.meta': ({ raw, t, h }) => `ADC ${raw} · threshold ${t} ± ${h}`,
      'pw.rate.on': ({ krw }) => `${krw} KRW/h while on`,
      'pw.rate.off': '0.00 KRW/h · PC off',
      'pw.note.real': 'Measured · field4 from the power teammate',
      'pw.note.est': ({ w, rate }) => `field4 empty · idle estimate ${w} W at ${rate} KRW/kWh`,
      'pw.note.off': 'No draw counted while off',
      'tmp.latest': 'Latest DS18B20 reading',
      'tmp.missing': 'Sensor not found in latest upload',
      'tmp.range': ({ lo, hi }) => `range ${lo}–${hi} °C`,
      'tmp.norange': 'no readings in window',
      'tmp.missingN': ({ n }) => ` · ${n} missing`,
      'snd.quiet': 'Quiet',
      'snd.active': 'Active',
      'snd.rule': ({ n }) => `Active above ${n}`,
      'snd.meta': ({ peak, n }) => `window peak ${peak} · Active above ${n}`,

      'tr.meta': '20-second samples',
      'tr.meta.win': ({ n, a, b }) => `20-second samples · last ${n} · ${a}–${b} KST`,
      'chart.empty': 'No samples yet',
      'chart.nolib': 'Charts unavailable, Chart.js could not load',
      'chart.light': 'Light',
      'chart.threshold': 'Threshold',
      'chart.temp': 'Temp',
      'chart.sound': 'Sound',
      'chart.active': 'Active',
      'chart.measured': 'Measured',
      'chart.est': 'Est.',
      'chart.tapo': 'Tapo reference',
      'tapo.loaded': ({ source, total, matches, invalid }) => `${source} · ${total} valid · ${matches} matched in window · ${invalid} missing/invalid`,
      'tapo.same': 'Enter a separate channel, not the main team channel.',
      'tapo.error': 'Could not load. Check watts format, channel ID, and Read API key.',
      'tapo.loading': 'Reading reference data…',
      'tapo.help': 'Instantaneous watts only · ±10 s matching',
      'tapo.channel': 'separate channel',
      'tapo.csv': 'CSV',
      'tapo.latest': 'Tapo reference',

      'ev.type.on': 'PC ON',
      'ev.type.off': 'PC OFF',
      'ev.type.missing': 'Missing sensor (temperature)',
      'ev.type.alert': 'After-hours waste alert',
      'ev.on': ({ ldr, at, ref, sim }) => `LDR ${ldr} reached ${at}+ · ${ref}${sim ? ' · simulated' : ''}`,
      'ev.off': ({ ldr, at, ref }) => `LDR ${ldr} fell to ${at} or below · ${ref}`,
      'ev.stillOn': ({ ldr, ref }) => `PC ON (still on) · LDR ${ldr} · ${ref}`,
      'ev.stillOff': ({ ldr, ref }) => `PC OFF (still off) · LDR ${ldr} · ${ref}`,
      'ev.missing': ({ ref }) => `field1 empty, DS18B20 not found · ${ref}`,
      'ev.alert': ({ at, win, w, est, krw }) => `PC ON at ${at} outside class hours ${win} · ${w}${est ? ' Est.' : ''} · ${krw} KRW/h`,
      'ev.simAlert': ({ clock, w, est }) => `Simulated after-hours check (clock ${clock}) · ${w}${est ? ' Est.' : ''} · Telegram indicator shown`,
      'log.meta': ({ n, a }) => `${n} events · ${a} after-hours alert${a === 1 ? '' : 's'}`,

      'set.needCh': 'Add a ThingSpeak Channel ID to switch to Live',
      'set.badCh': 'Channel ID is a number, for example 1234567',
      'set.badTime': 'Enter a time as HH:MM',
      'cls.label': 'Class hours',
      'cls.start': 'Start',
      'cls.end': 'End',
      'set.rule': ({ on, off }) => `ON at ${on} or more, OFF at ${off} or less, otherwise hold`,

      'csv.meta': ({ when, mode, start, end, t, h, w, rate }) => `# Team Analog · Room 304 Energy Waste Monitor · generated ${when} KST · mode ${mode} · 20-second samples · class hours ${start}-${end} · LDR threshold ${t} +/- ${h} · est ${w} W at ${rate} KRW/kWh · watts_source is field4 when present else estimate · missing temperature left blank (not zero)`,
    },
  };

  function tr(lang, key, params) {
    const v = I18N[lang][key];
    if (v === undefined) return key;
    if (typeof v !== 'function') return v;
    const p = {};
    if (params) Object.keys(params).forEach((k) => { const x = params[k]; p[k] = typeof x === 'function' ? x(lang) : x; });
    return v(p);
  }
  const lazy = (key, params) => (lang) => tr(lang, key, params);
  const durOf = (ms) => (lang) => fmtDuration(lang, ms);
  const pair = (key, params) => ({ ko: tr('ko', key, params), en: tr('en', key, params) });
  function joinPairs(...parts) {
    const pick = (l) => parts.map((x) => (typeof x === 'string' ? x : x[l])).join('');
    return { ko: pick('ko'), en: pick('en') };
  }
  // For places that hold one string only (document title, chart tooltips)
  function single(key, params) {
    const L = app.settings.lang;
    return L === 'both' ? `${tr('ko', key, params)} ${tr('en', key, params)}` : tr(L, key, params);
  }

  // ---------- State ----------
  const app = {
    settings: loadSettings(),
    demoStore: [],
    liveStore: [],
    tapo: { ref: null, message: null, generation: 0, controller: null },
    demo: { on: true, left: 30, level: 950 },
    sim: false,
    // Screenshot hooks, demo mode only (see boot): ?demoTemp=<C> and ?demoStale=1. Never used by live data.
    demoTemp: null,
    demoStale: false,
    alertLog: [],          // session alert list, see updateAlertLog (in memory only)
    alertFilter: 'active', // 'active' | 'all'
    simAlerts: new Map(),
    tgCfg: 'unknown', // unknown|yes|no|unreachable, from /api/telegram-status only
    tg: { sent: false, status: 'idle' }, // live Telegram alert state: idle|sending|sent|not_configured|failed
    lastUpdate: null,
    live: { status: 'idle', error: null, ctrl: null },
    timer: null,
    charts: null,
    windowRows: [],
    pendingLive: false,
    lastFocus: null,
  };

  // ---------- Settings ----------
  // Accepts HH:MM and HH:MM:SS (Safari type=time), returns HH:MM or null.
  function normTime(v) {
    const m = typeof v === 'string' ? /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?$/.exec(v.trim()) : null;
    return m ? `${m[1]}:${m[2]}` : null;
  }

  function sanitize(s) {
    const n = (v, d, min, max) => {
      const x = Number(v);
      return Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : d;
    };
    return {
      channelId: String(s.channelId ?? '').trim(),
      readKey: String(s.readKey ?? '').trim(),
      pollSec: Math.round(n(s.pollSec, DEFAULTS.pollSec, 5, 600)),
      threshold: Math.round(n(s.threshold, DEFAULTS.threshold, 0, 4095)),
      hysteresis: Math.round(n(s.hysteresis, DEFAULTS.hysteresis, 0, 2000)),
      estWatts: n(s.estWatts, DEFAULTS.estWatts, 1, 2000),
      rate: n(s.rate, DEFAULTS.rate, 0, 2000),
      costOffBelow: Math.round(n(s.costOffBelow, DEFAULTS.costOffBelow, 0, 4095)),
      classStart: normTime(s.classStart) ?? DEFAULTS.classStart,
      classEnd: normTime(s.classEnd) ?? DEFAULTS.classEnd,
      mode: s.mode === 'live' || s.mode === 'demo' ? s.mode : null,
      count: [30, 60, 120].includes(Number(s.count)) ? Number(s.count) : DEFAULTS.count,
      lang: LANGS.includes(s.lang) ? s.lang : DEFAULTS.lang,
    };
  }

  function loadSettings() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {}; } catch { saved = {}; }
    return sanitize({ ...DEFAULTS, ...saved });
  }

  function saveSettings() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(app.settings)); } catch { /* storage blocked: keep in memory */ }
  }

  function effectiveMode() {
    const s = app.settings;
    if (!s.channelId) return 'demo';
    return s.mode || 'live';
  }

  // ---------- Formatting ----------
  const fmtKst = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const fmtKstHM = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const fmtKstAll = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const fmtInt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

  const kst = (t) => fmtKst.format(t);
  const kstHM = (t) => fmtKstHM.format(t);

  function kstParts(t) {
    const parts = {};
    fmtKstAll.formatToParts(t).forEach((p) => { parts[p.type] = p.value; });
    return parts;
  }
  function kstDate(t) { const p = kstParts(t); return `${p.year}-${p.month}-${p.day}`; }
  function kstFull(t) { const p = kstParts(t); return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`; }
  function kstStamp(t) { const p = kstParts(t); return `${p.year}${p.month}${p.day}_${p.hour}${p.minute}`; }

  // Log time: HH:MM:SS today, MM-DD HH:MM:SS otherwise (same in every language)
  function logTime(t) {
    const p = kstParts(t);
    const time = `${p.hour}:${p.minute}:${p.second}`;
    return `${p.year}-${p.month}-${p.day}` === kstDate(Date.now()) ? time : `${p.month}-${p.day} ${time}`;
  }

  function fmtWatts(w) {
    if (w == null) return '—';
    return Number.isInteger(w) ? `${w} W` : `${w.toFixed(1)} W`;
  }

  function fmtDuration(lang, ms) {
    const min = Math.floor(ms / 60000);
    if (min < 1) return tr(lang, 'dur.under1');
    if (min < 60) return tr(lang, 'dur.min', { m: min });
    return tr(lang, 'dur.hm', { h: Math.floor(min / 60), m: min % 60 });
  }

  function fmtAgo(lang, ts) {
    const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
    if (s < 5) return tr(lang, 'ago.now');
    if (s < 60) return tr(lang, 'ago.sec', { n: s });
    const m = Math.floor(s / 60);
    if (m < 60) return tr(lang, 'ago.min', { n: m });
    return tr(lang, 'ago.long', { d: fmtDuration(lang, s * 1000) });
  }

  // ---------- Time rules ----------
  function minutesOf(hhmm) { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; }

  function isClassTime(d) {
    const s = minutesOf(app.settings.classStart);
    const e = minutesOf(app.settings.classEnd);
    const m = kstMinutes(d);
    return s <= e ? m >= s && m < e : m >= s || m < e;
  }

  // KST clock minutes since midnight (Asia/Seoul), independent of the host timezone.
  function kstMinutes(d) {
    const p = kstParts(d);
    return Number(p.hour) * 60 + Number(p.minute);
  }

  // Simulated "now": today's KST date at SIM_HOUR:SIM_MIN KST (no DST in Korea, UTC+9).
  function simNow() {
    const p = kstParts(new Date());
    return new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), SIM_HOUR - 9, SIM_MIN, 0, 0));
  }

  function hoursUntilNextClass(from) {
    const start = minutesOf(app.settings.classStart);
    const p = kstParts(from);
    const nowMin = Number(p.hour) * 60 + Number(p.minute) + Number(p.second) / 60;
    let diff = start - nowMin;
    if (diff <= 0) diff += 1440;
    return diff / 60;
  }

  // ---------- Pure view helpers (no DOM, no clock reads; exposed on window for tests) ----------
  const TL_FROM = 7 * 60;   // hours axis 07:00 ..
  const TL_TO = 23 * 60;    // .. 23:00
  const TL_PERIODS = 9;     // 1..9 교시, one hour each, starting at classStart
  const ALERT_CAP = 20;
  const pad2 = (n) => String(n).padStart(2, '0');

  // Timeline for the hero panel. rows: [{ t (ms), on (bool) }]; dayStartMs = KST midnight of "today" in epoch ms.
  // All positions are percentages of the 07-23 axis. Segments are PC ON coverage for that day: a sample covers
  // the time up to the next sample, or up to `nowMs` for the newest one, but never across a hole longer than gapMs.
  function buildTimeline({ classStart, classEnd, rows, nowMs, dayStartMs, gapMs = MAX_GAP_MS, sampleMs = SAMPLE_MS }) {
    const span = TL_TO - TL_FROM;
    const pct = (m) => ((m - TL_FROM) / span) * 100;
    const clip = (a, b) => {
      const from = Math.max(a, TL_FROM), to = Math.min(b, TL_TO);
      return to > from ? { from, to } : null;
    };
    const box = (r) => ({ from: r.from, to: r.to, left: pct(r.from), width: pct(r.to) - pct(r.from) });
    const s = minutesOf(classStart), e = minutesOf(classEnd);
    const windows = (s <= e ? [clip(s, e)] : [clip(s, 1440), clip(0, e)]).filter(Boolean).map(box);

    const periods = [];
    const periodsEnd = s <= e ? e : 1440;
    for (let i = 0; i < TL_PERIODS; i++) {
      const a = s + i * 60, b = a + 60;
      if (b > periodsEnd || b > TL_TO) break;
      if (a < TL_FROM) continue;
      periods.push({ n: i + 1, ...box({ from: a, to: b }) });
    }

    const raw = [];
    (rows || []).forEach((r, i, all) => {
      if (!r.on) return;
      const next = all[i + 1];
      let end;
      if (next) end = next.t - r.t <= gapMs ? next.t : r.t + sampleMs;
      else end = nowMs - r.t <= gapMs ? Math.max(nowMs, r.t) : r.t + sampleMs;
      const a = (r.t - dayStartMs) / 60000, b = (end - dayStartMs) / 60000;
      const last = raw[raw.length - 1];
      if (last && a <= last.to + 1e-6) last.to = Math.max(last.to, b);
      else raw.push({ from: a, to: b });
    });
    const segments = raw
      .map((r) => clip(Math.max(0, r.from), Math.min(1440, r.to)))
      .filter(Boolean)
      .map(box);

    const nm = (nowMs - dayStartMs) / 60000;
    const now = nm >= TL_FROM && nm <= TL_TO ? { pct: pct(nm), label: `${pad2(Math.floor(nm / 60))}:${pad2(Math.floor(nm % 60))}` } : null;
    const ticks = [];
    for (let h = TL_FROM / 60; h <= TL_TO / 60; h += 2) ticks.push({ pct: pct(h * 60), label: pad2(h) });
    return { from: TL_FROM, to: TL_TO, ticks, windows, periods, segments, now, classLabel: `${classStart}–${classEnd}` };
  }

  // Session alert list. active: [{ kind: 'waste' | 'temp' | 'stale', tg?: bool }] = what is firing right now.
  // An entry is ACTIVE while its kind fires, becomes resolved (해제) when it stops, and the list is capped
  // (oldest resolved entries go first). In memory only; nothing is stored or sent.
  function updateAlertLog(log, active, nowMs) {
    const firing = new Map(active.map((a) => [a.kind, a]));
    const next = log.map((e) => {
      if (e.state !== 'active') return e;
      const a = firing.get(e.kind);
      if (!a) return { ...e, state: 'resolved', until: nowMs };
      return a.tg && !e.tg ? { ...e, tg: true } : e;
    });
    active.forEach((a) => {
      if (next.some((e) => e.state === 'active' && e.kind === a.kind)) return;
      next.unshift({ id: `${a.kind}-${nowMs}-${next.length}`, kind: a.kind, state: 'active', since: nowMs, until: null, tg: Boolean(a.tg) });
    });
    while (next.length > ALERT_CAP) {
      let i = next.length - 1;
      while (i >= 0 && next[i].state === 'active') i--;
      if (i < 0) break;
      next.splice(i, 1);
    }
    return next;
  }

  if (typeof window !== 'undefined') window.TeamAnalogView = { buildTimeline, updateAlertLog, ALERT_CAP, TL_PERIODS };

  // ---------- Data helpers ----------
  function num(v) {
    if (v == null) return null;
    const s = String(v).trim();
    if (s === '') return null;
    const x = Number(s);
    return Number.isFinite(x) ? x : null;
  }

  function parseFeed(f) {
    return {
      id: num(f.entry_id),
      t: Date.parse(f.created_at),
      temp: num(f.field1),
      ldr: num(f.field2),
      sound: num(f.field3),
      watts: num(f.field4),
    };
  }

  function mergeStore(store, incoming) {
    const map = new Map(store.map((s) => [s.id ?? s.t, s]));
    incoming.forEach((s) => map.set(s.id ?? s.t, s));
    return [...map.values()].sort((a, b) => a.t - b.t).slice(-STORE_CAP);
  }

  // Same hysteresis as the firmware: ON at >= T+H, OFF at <= T-H, else hold.
  function computeStates(samples) {
    const { threshold: T, hysteresis: H } = app.settings;
    let st = null;
    return samples.map((s) => {
      const r = s.ldr;
      if (r != null) {
        if (st === null) st = r >= T;
        else if (r >= T + H) st = true;
        else if (r <= T - H) st = false;
      }
      return st === true;
    });
  }

  // ---------- Demo data (grounded in 17 Nov 2026 Room 304 readings) ----------
  const rand = (a, b) => a + Math.random() * (b - a);
  const randInt = (a, b) => Math.floor(rand(a, b + 1));
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;

  function demoOnLdr(firstOfStretch, spike) {
    if (firstOfStretch) { app.demo.level = randInt(820, 1150); return randInt(459, 620); }
    if (spike) return randInt(1900, 2500);
    app.demo.level = clamp(app.demo.level + randInt(-90, 90), 700, 1300);
    return Math.round(app.demo.level + randInt(-40, 40));
  }

  function generateDemo() {
    const n = 120;
    const end = Date.now();
    const plan = (i) => (i < 15 ? false : i < 45 ? true : i < 60 ? false : i < 100 ? true : i < 108 ? false : true);
    const missing = new Set([37, 38, 71]);
    const bursts = new Set([22, 23, 66, 67, 113]);
    const spikes = new Set([31, 88, 116]);
    const out = [];
    for (let i = 0; i < n; i++) {
      const on = plan(i);
      const first = on && (i === 0 || !plan(i - 1));
      const ldr = on ? demoOnLdr(first, spikes.has(i)) : randInt(53, 55);
      const drift = 21.69 + 0.44 * (0.5 - 0.5 * Math.cos((Math.PI * i) / (n - 1)));
      const temp = app.demoTemp != null ? app.demoTemp : missing.has(i) ? null : round(clamp(drift + rand(-0.02, 0.02), 21.69, 22.15), 2);
      const sound = bursts.has(i) ? randInt(1500, 3000) : randInt(110, 346);
      let watts = null;
      if (i >= 80) watts = on ? round(rand(55, 80), 1) : 0;
      else if (i >= 40) watts = 0;
      out.push({ id: 29 + i, t: end - (n - 1 - i) * SAMPLE_MS, temp, ldr, sound, watts });
    }
    out[n - 1].sound = 3012; // one clear burst near "now"
    app.demo.on = true;
    app.demo.left = randInt(20, 40);
    // ?demoStale=1: the newest sample is ~10 minutes old, so the stale state shows (demo only, display only)
    if (app.demoStale) out.forEach((s) => { s.t -= staleMs() + 8 * 60 * 1000; });
    return out;
  }

  function demoTick() {
    if (app.demoStale) { render(); return; } // keep the demo's last sample old
    const store = app.demoStore;
    const last = store[store.length - 1];
    const d = app.demo;
    d.left -= 1;
    let first = false;
    if (d.left <= 0) {
      d.on = !d.on;
      d.left = d.on ? randInt(20, 45) : randInt(6, 15);
      first = d.on;
    }
    const lastTemp = [...store].reverse().find((s) => s.temp != null)?.temp ?? 21.9;
    const sample = {
      id: (last?.id ?? 0) + 1,
      t: Date.now(),
      temp: app.demoTemp != null ? app.demoTemp : Math.random() < 0.04 ? null : round(clamp(lastTemp + rand(-0.02, 0.02), 21.69, 22.15), 2),
      ldr: d.on ? demoOnLdr(first, Math.random() < 0.06) : randInt(53, 55),
      sound: Math.random() < 0.06 ? randInt(1400, 3000) : randInt(110, 346),
      watts: d.on ? round(rand(55, 80), 1) : 0,
    };
    app.demoStore = mergeStore(store, [sample]);
    app.lastUpdate = Date.now();
    render();
  }

  // ---------- Live data ----------
  const fail = (key, params) => Object.assign(new Error(key), { i18n: { key, params } });

  async function pollLive() {
    const s = app.settings;
    if (!s.channelId) return;
    if (app.live.ctrl) app.live.ctrl.abort();
    const ctrl = new AbortController();
    app.live.ctrl = ctrl;
    if (!app.liveStore.length) { app.live.status = 'loading'; renderStatus(); }

    const url = new URL(`https://api.thingspeak.com/channels/${encodeURIComponent(s.channelId)}/feeds.json`);
    // Always load full history (STORE_CAP) so the after-class cost summary sees it; charts/KPIs window with S.count.
    url.searchParams.set('results', String(STORE_CAP));
    if (s.readKey) url.searchParams.set('api_key', s.readKey);

    try {
      const res = await fetch(url.toString(), { signal: ctrl.signal, cache: 'no-store' });
      if (!res.ok) {
        throw fail([400, 401, 404].includes(res.status) ? 'err.channel' : 'err.server', { code: res.status });
      }
      const json = await res.json();
      if (!json || typeof json !== 'object') throw fail('err.format');
      const feeds = Array.isArray(json.feeds) ? json.feeds : [];
      const parsed = feeds.map(parseFeed).filter((f) => Number.isFinite(f.t));
      if (!parsed.length) {
        app.live.status = 'empty';
      } else {
        app.liveStore = mergeStore(app.liveStore, parsed);
        app.live.status = 'ok';
      }
      app.live.error = null;
      app.lastUpdate = Date.now();
    } catch (err) {
      if (err.name === 'AbortError') return;
      app.live.status = 'error';
      app.live.error = err.i18n
        || (err instanceof TypeError ? { key: 'err.network' } : { key: 'err.other', params: { msg: String(err.message || err) } });
    } finally {
      if (app.live.ctrl === ctrl) app.live.ctrl = null;
    }
    if (effectiveMode() === 'live') render();
  }

  // ---------- Telegram alert (server-side send only: /api/telegram-alert) ----------
  async function postTelegram(last, onMinutes) {
    const S = app.settings;
    const tg = app.tg;
    tg.status = 'sending';
    renderTgNote(true);
    try {
      const res = await fetch(ALERT_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sentAt: Date.now(), pc1: 'ON', ldr: last.ldr ?? null,
          outsideClass: true, classStart: S.classStart, classEnd: S.classEnd, onMinutes,
        }),
      });
      let json = null;
      try { json = await res.json(); } catch { json = null; }
      if (json && json.ok === true) tg.status = 'sent';
      else if (json && json.reason === 'not_configured') tg.status = 'not_configured';
      else tg.status = 'failed';
    } catch {
      tg.status = 'failed';
    }
    renderTgNote(!$('afterHoursBanner').hidden);
    refreshAlertsFromState();
    fetchTgStatus();
  }

  // Status-only check: the server reports configured true/false, nothing else is read or shown.
  async function fetchTgStatus() {
    try {
      const res = await fetch(ALERT_STATUS_API);
      const json = await res.json();
      app.tgCfg = json && json.ok === true && typeof json.configured === 'boolean' ? (json.configured ? 'yes' : 'no') : 'unreachable';
    } catch {
      app.tgCfg = 'unreachable';
    }
    try { renderTgCard(deriveRows()); } catch { /* card is informational */ }
  }

  function renderTgCard(rows) {
    const last = rows[rows.length - 1];
    const on = last && last.on && !isStale(last);
    const live = effectiveMode() === 'live' && !app.sim;
    put('tgCfg', 'tgc.cfg', { s: lazy(`tgc.cfg.${app.tgCfg}`) });
    $('kpiTg').dataset.tone = app.tgCfg === 'yes' ? 'ok' : '';
    put('tgPreview', on ? 'tgc.preview' : 'tgc.preview.none');
    const st = app.tg.status;
    const res = !live || st === 'idle' ? lazy('tgc.last.none') : lazy(`tg.note.${st === 'not_configured' ? 'off' : st}`);
    put('tgLast', 'tgc.last', { s: res });
    put('tgRule', 'tgc.rule');
  }

  // One stale rule for the status bar and the ON logic: no upload for max(pollSec * 3 s, 120 s).
  // Live only (demo/sim have no upload age), except the ?demoStale=1 screenshot hook in demo mode.
  // Display/alert only: no sample is added or rewritten.
  function staleMs() { return Math.max(app.settings.pollSec * 3000, 120000); }
  function isStale(last) {
    if (!last || app.sim) return false;
    const mode = effectiveMode();
    if (mode !== 'live' && !(mode === 'demo' && app.demoStale)) return false;
    return Date.now() - last.t > staleMs();
  }

  // Same condition as the banner (outside class AND PC ON, 300 +/- 50 rule). Live only; once per ON stretch.
  // Stale is not an OFF: keep tg.sent so the same stretch is not alerted again when uploads resume.
  function maybeAlert(last, waste, rows, stale) {
    const tg = app.tg;
    if (stale) return;
    if (!waste) { tg.sent = false; if (tg.status !== 'sending') tg.status = 'idle'; return; }
    if (app.sim || effectiveMode() !== 'live' || !last) return;
    if (Date.now() - last.t > ALERT_FRESH_MS) return;
    if (tg.sent) return;
    tg.sent = true;
    postTelegram(last, onMinutes(rows));
  }

  function renderTgNote(waste) {
    const live = effectiveMode() === 'live' && !app.sim;
    const key = live && app.tg.status !== 'idle' ? `tg.note.${app.tg.status === 'not_configured' ? 'off' : app.tg.status}` : 'tg.note.display';
    put('alertNote', key);
    $('tgManual').hidden = !(live && waste);
  }

  // ---------- Scheduling ----------
  function schedule() {
    clearInterval(app.timer);
    if (app.live.ctrl) { app.live.ctrl.abort(); app.live.ctrl = null; }
    const ms = app.settings.pollSec * 1000;
    if (effectiveMode() === 'live') {
      pollLive();
      app.timer = setInterval(pollLive, ms);
    } else {
      app.timer = setInterval(demoTick, ms);
    }
  }

  // ---------- Derivation ----------
  function activeStore() { return effectiveMode() === 'live' ? app.liveStore : app.demoStore; }

  function deriveRows() {
    const S = app.settings;
    let samples = activeStore();
    let on = computeStates(samples);
    // Simulate after-hours: make sure the latest sample reads as PC ON.
    if (app.sim && samples.length && !on[on.length - 1]) {
      const k = Math.min(3, samples.length);
      samples = samples.map((s, i) => (i >= samples.length - k
        ? { ...s, ldr: Math.max(s.ldr ?? 0, S.threshold + S.hysteresis + 780 + (i % 3) * 37), simulated: true }
        : s));
      on = computeStates(samples);
    }
    const aligned = app.tapo.ref ? TapoReference.align(samples, app.tapo.ref.samples) : [];
    return samples.map((s, i) => {
      const real = Number.isFinite(s.watts) && s.watts >= 0;
      const watts = real ? s.watts : on[i] ? S.estWatts : 0;
      return { ...s, on: on[i], real, est: !real && on[i], wattsShown: watts, tapo: aligned[i] ?? null };
    });
  }

  function currentStretchStart(rows) {
    if (!rows.length) return { index: -1, bounded: false };
    const st = rows[rows.length - 1].on;
    // A hole longer than the stale threshold (or MAX_GAP_MS, whichever is stricter) restarts the stretch,
    // so the ON clock never spans a period the UI showed as PC OFF. No sample is added or rewritten.
    const cut = Math.min(MAX_GAP_MS, staleMs());
    for (let i = rows.length - 1; i > 0; i--) {
      if (rows[i - 1].on !== st || rows[i].t - rows[i - 1].t > cut) return { index: i, bounded: true };
    }
    return { index: 0, bounded: false };
  }

  // Whole minutes PC1 has been in its current ON stretch (full rows, same stretch rule as the PC KPI).
  function onMinutes(rows) {
    if (!rows.length) return 0;
    const st = currentStretchStart(rows);
    return Math.max(0, Math.floor((Date.now() - rows[st.index].t) / 60000));
  }

  // After-class summary: raw store (not the simulated rows), 2000-floor rule from cost-summary.js.
  function renderCost() {
    const S = app.settings;
    const samples = activeStore().map((r) => ({ t: r.t, ldr: r.ldr, watts: r.watts }));
    const res = CostSummary.summarize([{ label: 'PC1', samples }], {
      classStart: S.classStart, classEnd: S.classEnd, offBelow: S.costOffBelow, estWatts: S.estWatts, rate: S.rate,
    });
    const fill = (suffix, r, src) => {
      setText(`costH${suffix}`, `${r.onHours.toFixed(3)} h`);
      setText(`costK${suffix}`, r.kwh.toFixed(4));
      setText(`costR${suffix}`, r.krw.toFixed(2));
      const el = $(`costS${suffix}`);
      el.className = `cost__src--${src}`;
      put(`costS${suffix}`, `cost.src.${src}`);
    };
    fill('1', res.rows[0], res.rows[0].intervals ? res.rows[0].wattsSource : 'none');
    fill('T', res.totals, res.totals.intervals ? res.totals.wattsSource : 'none');
    put('costMeta', 'cost.meta', { n: samples.length });
    put('costSettings', 'cost.settings', { end: S.classEnd, w: S.estWatts, rate: S.rate });
    put('costRule', 'cost.rule', { off: S.costOffBelow, gaps: res.totals.skippedGaps });
  }

  function krwPerHour(w) { return (w / 1000) * app.settings.rate; }

  // Events keep their parameters, not finished text, so the log and the CSV
  // can be written in whichever language is active.
  function buildEvents(rows) {
    const S = app.settings;
    const events = [];
    let alerted = false;
    rows.forEach((r, i) => {
      const ref = r.id != null ? `entry #${r.id}` : lazy('ref.sample');
      if (i > 0 && r.on !== rows[i - 1].on) {
        events.push(r.on
          ? { t: r.t, kind: 'on', cls: 'on', p: { ldr: fmtInt.format(r.ldr ?? 0), at: S.threshold + S.hysteresis, ref, sim: Boolean(r.simulated) } }
          : { t: r.t, kind: 'off', cls: 'off', p: { ldr: fmtInt.format(r.ldr ?? 0), at: S.threshold - S.hysteresis, ref } });
      } else if (i > 0 && !r.simulated && Math.floor(r.t / HEARTBEAT_MS) !== Math.floor(rows[i - 1].t / HEARTBEAT_MS)) {
        events.push({ t: r.t, kind: r.on ? 'stillOn' : 'stillOff', cls: r.on ? 'on' : 'off', p: { ldr: fmtInt.format(r.ldr ?? 0), ref } });
      }
      if (r.temp == null) {
        events.push({ t: r.t, kind: 'missing', cls: 'missing', p: { ref } });
      }
      if (!r.on) { alerted = false; return; }
      if (!alerted && !isClassTime(new Date(r.t))) {
        alerted = true;
        const w = r.wattsShown;
        events.push({ t: r.t, kind: 'alert', cls: 'alert', p: { at: kstHM(r.t), win: `${S.classStart}–${S.classEnd}`, w: fmtWatts(w), est: r.est, krw: krwPerHour(w).toFixed(2) } });
      }
    });
    app.simAlerts.forEach((a) => events.push(a));
    return events.map((e, i) => ({ ...e, seq: i })).sort((a, b) => b.t - a.t || b.seq - a.seq);
  }

  // ---------- Rendering ----------
  const painted = new WeakMap();

  // Write a Korean and an English span into el. Skips the DOM when nothing changed.
  function putPair(el, pr) {
    const sig = `${pr.ko}\u0000${pr.en}`;
    if (painted.get(el) === sig) return;
    painted.set(el, sig);
    const ko = document.createElement('span');
    ko.className = 'ko'; ko.lang = 'ko'; ko.textContent = pr.ko;
    const en = document.createElement('span');
    en.className = 'en'; en.lang = 'en'; en.textContent = pr.en;
    el.replaceChildren(ko, ' ', en);
  }
  function put(id, key, params) { putPair($(id), pair(key, params)); }

  // Language-neutral text: numbers, units, codes
  function setText(id, text) {
    const el = $(id);
    painted.delete(el);
    if (el.textContent !== text) el.textContent = text;
  }

  function render() {
    const rows = deriveRows();
    const last = rows[rows.length - 1];
    const realNow = new Date();
    const outsideNow = app.sim || !isClassTime(realNow);
    const stale = isStale(last);
    const waste = Boolean(last && last.on && outsideNow && !stale);

    // Register a log entry the first time the simulated alert fires for this ON stretch.
    if (waste && app.sim && isClassTime(new Date(last.t))) {
      const st = currentStretchStart(rows);
      const key = `${effectiveMode()}-${rows[st.index]?.id ?? rows[st.index]?.t}`;
      if (!app.simAlerts.has(key)) {
        app.simAlerts.set(key, {
          t: Date.now(), kind: 'simAlert', cls: 'alert',
          p: { clock: SIM_CLOCK, w: fmtWatts(last.wattsShown), est: last.est },
        });
      }
    }

    renderStatus(rows);
    $('statusline').dataset.alert = stale ? 'stale' : waste ? 'waste' : '';
    renderHeader(rows, last, waste, stale);
    renderJudgment(last, waste, stale);
    renderBanner(last, waste, rows);
    renderTempWarn(last);
    refreshAlerts(waste, tempActive(last), stale);
    renderTimeline(rows);
    maybeAlert(last, waste, rows, stale);
    renderKpis(rows, last, waste, stale);
    renderTgCard(rows);
    renderCost();
    renderReference(rows);
    renderCharts(rows);
    renderLog(buildEvents(rows));
    syncTimeFields(); // guarded: never touches a field that is being edited
  }

  function renderStatus(rows = deriveRows()) {
    const S = app.settings;
    let tone = 'neutral';
    let text;
    if (effectiveMode() === 'demo') {
      text = pair('status.demo', { sec: S.pollSec });
      const lastDemo = rows[rows.length - 1];
      if (isStale(lastDemo)) { // only with ?demoStale=1
        tone = 'warn';
        text = pair('status.stale.demo', { d: durOf(Date.now() - lastDemo.t) });
      }
    } else {
      const ch = S.channelId;
      const st = app.live.status;
      const lastLive = app.liveStore[app.liveStore.length - 1];
      if (st === 'loading' || st === 'idle') {
        text = pair('status.connecting', { ch });
      } else if (st === 'error') {
        tone = 'bad';
        const e = app.live.error || { key: 'err.network' };
        text = joinPairs(
          pair('status.error', { ch, why: lazy(e.key, e.params) }),
          lastLive ? pair('status.since', { t: kst(lastLive.t) }) : '',
        );
      } else if (st === 'empty' && !app.liveStore.length) {
        tone = 'warn';
        text = pair('status.empty', { ch });
      } else {
        tone = 'ok';
        text = pair('status.ok', { ch, sec: S.pollSec });
        const lastT = rows[rows.length - 1]?.t;
        if (lastT && Date.now() - lastT > staleMs()) {
          tone = 'warn';
          text = pair('status.stale', { ch, d: durOf(Date.now() - lastT) });
        }
      }
    }
    if (app.sim) text = joinPairs(text, pair('status.sim', { clock: SIM_CLOCK }));
    $('statusbar').dataset.tone = tone;
    $('statusline').dataset.tone = tone;
    putPair($('statusText'), text);
  }

  // Radio groups use a roving tabindex: only the checked option is in the tab order.
  function syncRadios(selector, isOn) {
    document.querySelectorAll(selector).forEach((b) => {
      const on = isOn(b);
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    });
  }

  function renderHeader(rows, last, waste, stale) {
    const mode = effectiveMode();
    syncRadios('[data-mode]', (b) => b.dataset.mode === mode);
    syncRadios('[data-count]', (b) => Number(b.dataset.count) === app.settings.count);
    $('simToggle').checked = app.sim;
    $('brandLed').dataset.state = !last ? 'unknown' : waste ? 'waste' : last.on && !stale ? 'on' : 'off';
    renderUpdated(rows, last);
  }

  function renderUpdated(rows, last) {
    if (!app.lastUpdate) { put('updatedAt', 'updated.wait'); return; }
    const stamp = app.lastUpdate;
    const entry = !last ? lazy('count.none')
      : last.id != null ? `entry #${last.id}` : lazy('count.samples', { n: rows.length });
    put('updatedAt', 'updated', { time: kst(stamp), ago: (l) => fmtAgo(l, stamp), entry });
  }

  function renderJudgment(last, waste, stale) {
    const S = app.settings;
    put('siteMeta', 'judge.meta', { win: `${S.classStart}–${S.classEnd}` });
    let tone = 'neutral';
    let state = 'wait';
    let params;
    if (!last) {
      state = 'wait';
    } else if (stale) {
      tone = 'watch';
      state = 'stale';
    } else if (waste) {
      tone = 'bad';
      state = 'waste';
      params = { w: fmtWatts(last.wattsShown), src: lazy(last.est ? 'src.est' : 'src.measured'), krw: krwPerHour(last.wattsShown).toFixed(2) };
    } else if (last.on) {
      tone = 'ok';
      state = 'class';
    } else {
      tone = 'ok';
      state = 'off';
    }
    $('judgment').dataset.tone = tone;
    put('judgmentKicker', `judge.${state}.k`);
    put('judgmentText', `judge.${state}.t`, params);
  }

  // Display-only pink warning. Never sends anything (no Telegram).
  const TEMP_WARN_C = 24;
  function tempActive(last) {
    const t = last ? last.temp : null;
    return typeof t === 'number' && Number.isFinite(t) && t >= TEMP_WARN_C;
  }
  function renderTempWarn(last) {
    const el = $('tempWarnBanner');
    const t = last ? last.temp : null;
    const show = tempActive(last);
    el.hidden = !show;
    if (!show) return;
    put('tempWarnTitle', 'tempwarn.title');
    put('tempWarnText', 'tempwarn.text');
    setText('tempWarnValue', `${t.toFixed(1)} °C`);
  }

  function renderBanner(last, waste, rows) {
    const banner = $('afterHoursBanner');
    banner.hidden = !waste;
    renderTgNote(waste);
    if (!waste) return;
    const S = app.settings;
    const now = app.sim ? simNow() : new Date();
    const w = last.wattsShown;
    const perHour = krwPerHour(w);
    const hrs = hoursUntilNextClass(now);
    setText('alertWatts', fmtWatts(w));
    $('alertEst').hidden = !last.est;
    setText('alertRate', `${perHour.toFixed(2)} KRW/h`);
    put('alertUntilLabel', 'alert.until', { t: S.classStart });
    setText('alertUntil', `${fmtInt.format(Math.round(perHour * hrs))} KRW`);
    put('alertText', app.sim ? 'alert.text.sim' : 'alert.text.now');
  }

  function renderKpis(rows, last, waste, stale) {
    const S = app.settings;
    const win = rows.slice(-S.count);

    // PC status
    let factDur = { ko: '', en: '' };
    let factPcSub = { ko: '', en: '' };
    const pc = $('kpiPc');
    if (!last) {
      pc.dataset.tone = '';
      $('pcLed').dataset.state = 'unknown';
      setText('pcState', '—');
      put('pcDuration', 'kpi.none');
      put('pcMeta', 'pc.meta', { raw: '—', t: S.threshold, h: S.hysteresis });
    } else {
      const isOn = last.on && !stale;
      pc.dataset.tone = waste ? 'waste' : isOn ? 'ok' : '';
      $('pcLed').dataset.state = waste ? 'waste' : isOn ? 'on' : 'off';
      setText('pcState', isOn ? 'ON' : 'OFF');
      const st = currentStretchStart(rows);
      const ms = Math.max(0, Date.now() - rows[st.index].t);
      // "at least" only when the whole window is one stretch and it is long enough to say so
      const atLeast = !st.bounded && ms >= 60000;
      const line = stale ? pair('pc.stale') : pair(`pc.${last.on ? 'on' : 'off'}${atLeast ? '.min' : ''}`, { d: durOf(ms) });
      factDur = last.simulated ? joinPairs(line, pair('pc.simulated')) : line;
      putPair($('pcDuration'), factDur);
      const fline = stale ? pair('pcf.stale') : pair(`pcf.${last.on ? 'on' : 'off'}${atLeast ? '.min' : ''}`, { d: durOf(ms) });
      factPcSub = last.simulated ? joinPairs(fline, pair('pc.simulated')) : fline;
      put('pcMeta', 'pc.meta', { raw: last.ldr == null ? '—' : fmtInt.format(last.ldr), t: S.threshold, h: S.hysteresis });
    }

    // Power and waste
    const tag = $('powerTag');
    if (!last) {
      setText('powerValue', '—');
      tag.hidden = true;
      setText('powerCost', '—');
      put('powerNote', 'kpi.wait');
    } else {
      setText('powerValue', fmtWatts(last.wattsShown));
      tag.hidden = !last.est;
      if (last.on || last.real) put('powerCost', 'pw.rate.on', { krw: krwPerHour(last.wattsShown).toFixed(2) });
      else put('powerCost', 'pw.rate.off');
      if (last.real) put('powerNote', 'pw.note.real');
      else if (last.est) put('powerNote', 'pw.note.est', { w: S.estWatts, rate: S.rate });
      else put('powerNote', 'pw.note.off');
    }

    // Temperature
    const tk = $('kpiTemp');
    const temps = win.map((r) => r.temp).filter((v) => v != null);
    const missingCount = win.length - temps.length;
    if (!last) {
      tk.dataset.tone = '';
      setText('tempValue', '—');
      put('tempSub', 'kpi.wait');
      setText('tempRange', '—');
    } else {
      if (last.temp == null) {
        tk.dataset.tone = 'missing';
        setText('tempValue', '—');
        put('tempSub', 'tmp.missing');
      } else {
        tk.dataset.tone = tempActive(last) ? 'hot' : '';
        setText('tempValue', `${last.temp.toFixed(2)} °C`);
        put('tempSub', 'tmp.latest');
      }
      const range = temps.length
        ? pair('tmp.range', { lo: Math.min(...temps).toFixed(2), hi: Math.max(...temps).toFixed(2) })
        : pair('tmp.norange');
      putPair($('tempRange'), missingCount ? joinPairs(range, pair('tmp.missingN', { n: missingCount })) : range);
    }

    // Sound
    const badge = $('soundBadge');
    if (!last || last.sound == null) {
      setText('soundValue', '—');
      badge.hidden = true;
      put('soundMeta', 'snd.rule', { n: SOUND_ACTIVE });
    } else {
      setText('soundValue', fmtInt.format(last.sound));
      const active = last.sound > SOUND_ACTIVE;
      badge.hidden = false;
      badge.dataset.tone = active ? 'active' : 'quiet';
      put('soundBadgeText', active ? 'snd.active' : 'snd.quiet');
      const peak = Math.max(...win.map((r) => r.sound ?? 0));
      put('soundMeta', 'snd.meta', { peak: fmtInt.format(peak), n: SOUND_ACTIVE });
    }

    // Hero summary row: the same readings as the cards above, nothing new is derived here
    setText('factPc', !last ? '—' : last.on && !stale ? 'ON' : 'OFF');
    putPair($('factPcDur'), factPcSub);
    $('factPcDur').dataset.stale = last && stale ? 'yes' : 'no';
    setText('factTemp', !last || last.temp == null ? '—' : `${last.temp.toFixed(1)} °C`);
    if (!last || last.sound == null) setText('factSound', '—');
    else putPair($('factSound'), pair(last.sound > SOUND_ACTIVE ? 'snd.active' : 'snd.quiet'));
    if (!last) setText('factUpload', '—');
    else putPair($('factUpload'), { ko: fmtAgo('ko', last.t), en: fmtAgo('en', last.t) });
  }

  // ---------- Alerts list and timeline ----------
  // What fires now is already decided elsewhere (banner, temperature rule, stale rule); this only records it.
  function refreshAlerts(waste, temp, stale) {
    const live = effectiveMode() === 'live' && !app.sim;
    const active = [];
    if (waste) active.push({ kind: 'waste', tg: live && app.tg.sent && app.tg.status === 'sent' });
    if (temp) active.push({ kind: 'temp' });
    if (stale) active.push({ kind: 'stale' });
    app.alertLog = updateAlertLog(app.alertLog, active, Date.now());
    renderAlerts();
  }

  // Same, for callers that only have the DOM state (the Telegram request finishing later)
  function refreshAlertsFromState() {
    const rows = deriveRows();
    refreshAlerts(!$('afterHoursBanner').hidden, !$('tempWarnBanner').hidden, isStale(rows[rows.length - 1]));
  }

  function renderAlerts() {
    const log = app.alertLog;
    const activeCount = log.filter((e) => e.state === 'active').length;
    const shown = (app.alertFilter === 'all' ? log.slice() : log.filter((e) => e.state === 'active'))
      .sort((a, b) => (a.state === b.state ? 0 : a.state === 'active' ? -1 : 1) || b.since - a.since);
    syncRadios('[data-alert-filter]', (b) => b.dataset.alertFilter === app.alertFilter);
    $('alertsPanel').dataset.active = String(activeCount);
    // Accent follows the most severe active alert: waste red > temp pink > stale amber, neutral when none
    const activeKinds = log.filter((e) => e.state === 'active').map((e) => e.kind);
    $('alertsPanel').dataset.sev = ['waste', 'temp', 'stale'].find((k) => activeKinds.includes(k)) || 'none';
    $('alertsEmpty').hidden = activeCount > 0;
    put('alertsEmpty', 'al.empty');
    const items = shown.map((e) => {
      const li = document.createElement('li');
      li.className = 'al';
      li.dataset.kind = e.kind;
      li.dataset.state = e.state;
      li.dataset.tg = e.tg ? 'yes' : 'no';
      const title = document.createElement('div');
      title.className = 'al__tx';
      title.append(pairSpan('al__title t', pair(`al.kind.${e.kind}`)));
      if (e.tg) title.append(pairSpan('al__chip t', pair('al.tg')));
      const when = document.createElement('span');
      when.className = 'al__tm num';
      when.textContent = e.until ? `${kstHM(e.since)}–${kstHM(e.until)}` : kstHM(e.since);
      li.append(pairSpan(`al__st al__st--${e.state === 'active' ? e.kind : 'done'}`, pair(e.state === 'active' ? 'al.active' : 'al.done')), title, when);
      return li;
    });
    $('alertsList').replaceChildren(...items);
  }

  function renderTimeline(rows) {
    const S = app.settings;
    const nowMs = Date.now();
    const p = kstParts(new Date(nowMs));
    const dayStartMs = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), -9, 0, 0, 0); // KST midnight
    const tl = buildTimeline({
      classStart: S.classStart, classEnd: S.classEnd,
      rows: rows.map((r) => ({ t: r.t, on: r.on })),
      nowMs, dayStartMs, gapMs: Math.min(MAX_GAP_MS, staleMs()), sampleMs: SAMPLE_MS,
    });
    const at = (cls, left, width) => {
      const d = document.createElement('div');
      d.className = cls;
      d.style.left = `${left}%`;
      if (width != null) d.style.width = `${width}%`;
      return d;
    };
    const plot = [];
    tl.windows.forEach((w) => plot.push(at('tl__class', w.left, w.width)));
    tl.periods.forEach((pd) => {
      const d = at('tl__period', pd.left, pd.width);
      d.append(pairSpan('tl__plabel', pair('tl.period', { n: pd.n })));
      plot.push(d);
    });
    tl.segments.forEach((sg) => plot.push(at('tl__seg', sg.left, sg.width)));
    if (tl.now) plot.push(at('tl__now', tl.now.pct, null));
    const track = $('tlTrack');
    track.dataset.periods = String(tl.periods.length);
    track.dataset.segments = String(tl.segments.length);
    track.dataset.window = tl.classLabel;
    track.dataset.now = tl.now ? tl.now.label : '';
    track.replaceChildren(...plot);

    const axis = tl.ticks.map((t) => {
      const d = at('tl__tick num', t.pct, null);
      d.textContent = t.label;
      return d;
    });
    if (tl.now) {
      const chip = at('tl__nowlbl num', tl.now.pct, null);
      chip.textContent = tl.now.label;
      axis.push(chip);
    }
    $('tlAxis').replaceChildren(...axis);
    put('tlCap', 'tl.class', { win: tl.classLabel });
  }

  function renderClock() {
    setText('kstClock', `${kst(Date.now())} KST`);
  }

  // ---------- Charts ----------
  function baseOptions({ yMin, suggestedMax, unit, digits = 0 }) {
    return {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      normalized: true,
      interaction: { mode: 'index', intersect: false },
      layout: { padding: { top: 4, right: 4 } },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#0f172a',
          titleColor: '#fff',
          bodyColor: '#e2e8f0',
          titleFont: { family: MONO, size: 11, weight: '500' },
          bodyFont: { family: '"IBM Plex Sans", "IBM Plex Sans KR", system-ui, sans-serif', size: 12 },
          padding: 8,
          cornerRadius: 6,
          displayColors: false,
          callbacks: {
            title: (items) => {
              const r = app.windowRows[items[0]?.dataIndex];
              if (!r) return '';
              return `${kst(r.t)} KST${r.id != null ? ` · #${r.id}` : ''}`;
            },
            label: (item) => {
              const name = single(`chart.${item.dataset.key}`);
              const v = item.parsed.y;
              if (v == null || Number.isNaN(v)) return `${name}: —`;
              return `${name}: ${v.toFixed(digits)}${unit ? ` ${unit}` : ''}`;
            },
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          border: { color: COLORS.axis },
          ticks: { color: COLORS.tick, font: { family: MONO, size: 11 }, maxRotation: 0, autoSkip: true, maxTicksLimit: 7 },
        },
        y: {
          min: yMin,
          suggestedMax,
          grace: '8%',
          grid: { color: COLORS.grid, drawTicks: false },
          border: { display: false },
          ticks: { color: COLORS.tick, font: { family: MONO, size: 11 }, maxTicksLimit: 5, padding: 8 },
        },
      },
      elements: {
        point: { radius: 0, hoverRadius: 3, hitRadius: 6 },
        line: { borderWidth: 1.5, tension: 0.2 },
      },
    };
  }

  // Each dataset carries an I18N key; the tooltip reads it in the active language.
  function refLine(key) {
    return { key, label: tr('en', `chart.${key}`), data: [], borderColor: COLORS.inkSoft, borderWidth: 1, borderDash: [4, 4], pointRadius: 0, pointHoverRadius: 0, tension: 0 };
  }
  function series(key, extra) {
    return { key, label: tr('en', `chart.${key}`), data: [], borderColor: COLORS.ink, ...extra };
  }

  function initCharts() {
    if (!window.Chart) return null;
    Chart.defaults.font.family = '"IBM Plex Sans", "IBM Plex Sans KR", system-ui, sans-serif';
    Chart.defaults.color = COLORS.tick;

    const light = new Chart($('chartLight'), {
      type: 'line',
      data: { labels: [], datasets: [
        series('light', { segment: { borderColor: (ctx) => (app.windowRows[ctx.p1DataIndex]?.on ? COLORS.ok : COLORS.ink) } }),
        refLine('threshold'),
      ] },
      options: baseOptions({ yMin: 0, unit: 'ADC' }),
    });

    const temp = new Chart($('chartTemp'), {
      type: 'line',
      data: { labels: [], datasets: [series('temp', { spanGaps: false })] },
      options: baseOptions({ unit: '°C', digits: 2 }),
    });
    temp.options.scales.y.ticks.callback = (v) => Number(v).toFixed(2);

    const sound = new Chart($('chartSound'), {
      type: 'line',
      data: { labels: [], datasets: [series('sound', { tension: 0 }), refLine('active')] },
      options: baseOptions({ yMin: 0, unit: 'ADC' }),
    });

    const power = new Chart($('chartPower'), {
      type: 'line',
      data: { labels: [], datasets: [
        series('measured', { stepped: true, spanGaps: false }),
        series('est', { borderColor: COLORS.est, borderDash: [5, 4], stepped: true, spanGaps: false }),
        series('tapo', { borderColor: '#6d28d9', tension: 0, pointRadius: 2.5, spanGaps: false,
          segment: { borderColor: (ctx) => TapoReference.canConnect(app.windowRows[ctx.p0DataIndex], app.windowRows[ctx.p1DataIndex]) ? '#6d28d9' : 'transparent' } }),
      ] },
      options: baseOptions({ yMin: 0, suggestedMax: 100, unit: 'W', digits: 1 }),
    });
    power.options.plugins.tooltip.filter = (item) => item.parsed.y != null;

    return { light, temp, sound, power };
  }

  function renderCharts(rows) {
    const S = app.settings;
    const win = rows.slice(-S.count);
    app.windowRows = win;
    if (win.length) put('trendsMeta', 'tr.meta.win', { n: win.length, a: kstHM(win[0].t), b: kstHM(win[win.length - 1].t) });
    else put('trendsMeta', 'tr.meta');
    setText('thresholdLegend', String(S.threshold));
    setText('estLegend', `${S.estWatts} W`);

    const emptyText = pair(app.charts ? 'chart.empty' : 'chart.nolib');
    document.querySelectorAll('.panel__empty').forEach((el) => {
      el.hidden = win.length > 0 && Boolean(app.charts);
      putPair(el, emptyText);
    });
    if (!app.charts) return;

    const labels = win.map((r) => kstHM(r.t));
    const { light, temp, sound, power } = app.charts;

    light.data.labels = labels;
    light.data.datasets[0].data = win.map((r) => r.ldr);
    light.data.datasets[1].data = win.map(() => S.threshold);

    temp.data.labels = labels;
    temp.data.datasets[0].data = win.map((r) => r.temp);

    sound.data.labels = labels;
    sound.data.datasets[0].data = win.map((r) => r.sound);
    sound.data.datasets[1].data = win.map(() => SOUND_ACTIVE);

    power.data.labels = labels;
    power.data.datasets[0].data = win.map((r) => (r.real ? r.watts : null));
    power.data.datasets[1].data = win.map((r) => (r.est ? r.wattsShown : null));
    power.data.datasets[2].data = win.map((r) => r.tapo?.w ?? null);

    [light, temp, sound, power].forEach((c) => c.update('none'));
  }

  // ---------- Event log ----------
  let lastEvents = [];

  function pairSpan(className, pr) {
    const span = document.createElement('span');
    span.className = className;
    putPair(span, pr);
    return span;
  }

  function renderLog(events) {
    lastEvents = events;
    const frag = document.createDocumentFragment();
    events.slice(0, 300).forEach((e) => {
      const row = document.createElement('tr');
      const tdTime = document.createElement('td');
      tdTime.className = 't-time';
      tdTime.textContent = logTime(e.t);
      const tdType = document.createElement('td');
      const ev = document.createElement('span');
      ev.className = `ev ev--${e.cls}`;
      ev.appendChild(pairSpan('t', pair(`ev.type.${e.cls}`)));
      tdType.appendChild(ev);
      const tdDetail = document.createElement('td');
      tdDetail.className = 't-detail';
      tdDetail.appendChild(pairSpan('t t--body', pair(`ev.${e.kind}`, e.p)));
      row.append(tdTime, tdType, tdDetail);
      frag.appendChild(row);
    });
    $('logBody').replaceChildren(frag);
    $('logEmpty').hidden = events.length > 0;
    const alerts = events.filter((e) => e.cls === 'alert').length;
    if (events.length) put('logMeta', 'log.meta', { n: events.length, a: alerts });
    else setText('logMeta', '');
  }

  // ---------- CSV export ----------
  function csvCell(v) {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  function download(name, rows) {
    const text = '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // The CSV follows the language switch: 한/영 writes Korean and English columns
  // (type_ko, type_en, detail_ko, detail_en) and two comment lines; EN or 한국어 writes one.
  function exportCsv() {
    const now = Date.now();
    const stamp = kstStamp(now);
    const S = app.settings;
    const langs = S.lang === 'both' ? ['ko', 'en'] : [S.lang];
    const metaParams = { when: kstFull(now), mode: effectiveMode(), start: S.classStart, end: S.classEnd, t: S.threshold, h: S.hysteresis, w: S.estWatts, rate: S.rate };
    const meta = langs.map((l) => [tr(l, 'csv.meta', metaParams)]);

    const events = [...meta, ['time_kst', 'time_iso', 'event', ...langs.map((l) => `type_${l}`), ...langs.map((l) => `detail_${l}`)]];
    lastEvents.forEach((e) => events.push([
      kstFull(e.t),
      new Date(e.t).toISOString(),
      EVENT_CODE[e.kind],
      ...langs.map((l) => tr(l, `ev.type.${e.cls}`)),
      ...langs.map((l) => tr(l, `ev.${e.kind}`, e.p)),
    ]));
    download(`analog_room304_events_${stamp}.csv`, events);

    const samples = [...meta, ['created_at', 'time_kst', 'entry_id', 'temperature_c', 'ldr_raw', 'pc_state', 'sound_p2p', 'watts', 'watts_source', 'field4_watts', 'estimated_watts', 'tapo_watts', 'tapo_time_iso', 'tapo_source', 'field4_minus_tapo_watts']];
    app.windowRows.forEach((r) => samples.push([
      new Date(r.t).toISOString(), kstFull(r.t), r.id ?? '', r.temp == null ? '' : r.temp.toFixed(2), r.ldr ?? '',
      r.on ? 'ON' : 'OFF', r.sound ?? '', r.wattsShown, r.real ? 'field4' : r.est ? 'estimate' : 'off',
      r.real ? r.watts : '', r.est ? r.wattsShown : '', r.tapo?.w ?? '',
      r.tapo?.w == null ? '' : new Date(r.tapo.t).toISOString(),
      r.tapo?.w == null ? '' : app.tapo.ref?.source,
      r.real && r.tapo?.w != null ? Number((r.watts - r.tapo.w).toFixed(3)) : '',
    ]));
    setTimeout(() => download(`analog_room304_samples_${stamp}.csv`, samples), 400);
  }

  // ---------- Language ----------
  function applyLang() {
    const L = app.settings.lang;
    const root = document.documentElement;
    root.dataset.lang = L;
    root.lang = L === 'en' ? 'en' : 'ko';
    document.title = L === 'both' ? `${tr('ko', 'doc.title')} · ${tr('en', 'doc.sub')}` : tr(L, 'doc.title');
    syncRadios('[data-lang-opt]', (b) => b.dataset.langOpt === L);
  }

  function setLang(lang) {
    if (!LANGS.includes(lang) || lang === app.settings.lang) return;
    app.settings.lang = lang;
    saveSettings();
    applyLang();
  }

  // ---------- Settings dialog ----------
  const dialog = $('settingsDialog');
  const fields = {
    channelId: $('sChannel'), readKey: $('sKey'), pollSec: $('sPoll'),
    threshold: $('sThreshold'), hysteresis: $('sHyst'),
    estWatts: $('sWatts'), rate: $('sRate'), costOffBelow: $('sCostOff'),
    classStart: $('sStart'), classEnd: $('sEnd'),
  };
  // Main-screen class-time editors; kept in sync with the dialog fields.
  const mainTime = { classStart: $('mStart'), classEnd: $('mEnd') };
  const timeErr = { sStart: $('sStartErr'), sEnd: $('sEndErr'), mStart: $('mStartErr'), mEnd: $('mEndErr') };

  function setTimeInvalid(el, bad) {
    if (bad) el.setAttribute('aria-invalid', 'true'); else el.removeAttribute('aria-invalid');
    const msg = timeErr[el.id];
    msg.hidden = !bad;
    if (bad) put(msg.id, 'set.badTime');
  }

  // A main time field is "in edit" while focused or while its text differs from the saved HH:MM
  // (partial, empty, HH:MM:SS, invalid). Background refreshes must not touch such a field.
  function isTimeFieldEditing(el) {
    const k = el === mainTime.classEnd ? 'classEnd' : 'classStart';
    return el === document.activeElement || el.value !== app.settings[k];
  }

  // force = explicit user commit (dialog Save / boot): overwrite everything.
  function syncTimeFields(force = false) {
    ['classStart', 'classEnd'].forEach((k) => {
      if (force || !dialog.open) {
        fields[k].value = app.settings[k];
        setTimeInvalid(fields[k], false);
      }
      if (force || !isTimeFieldEditing(mainTime[k])) {
        mainTime[k].value = app.settings[k];
        setTimeInvalid(mainTime[k], false);
      }
    });
  }

  function fillForm(src) {
    Object.entries(fields).forEach(([k, el]) => { el.value = src[k] ?? ''; el.removeAttribute('aria-invalid'); });
    ['classStart', 'classEnd'].forEach((k) => setTimeInvalid(fields[k], false));
    updateRuleHint();
  }

  function updateRuleHint() {
    const t = Number(fields.threshold.value) || 0;
    const h = Number(fields.hysteresis.value) || 0;
    put('ruleHint', 'set.rule', { on: t + h, off: Math.max(0, t - h) });
    put('costRuleHint', 'cost.ruleHint', { off: Number(fields.costOffBelow.value) || 0 });
  }

  function showNotice(key) {
    $('settingsNotice').hidden = !key;
    if (key) put('settingsNotice', key);
    else setText('settingsNotice', '');
  }

  function openSettings(noticeKey) {
    app.lastFocus = document.activeElement;
    fillForm(app.settings);
    showNotice(noticeKey);
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    fields.channelId.focus();
  }

  function closeSettings() {
    app.pendingLive = false;
    if (dialog.open) dialog.close();
  }

  function onSettingsSubmit(e) {
    e.preventDefault();
    const ch = fields.channelId.value.trim();
    if (ch && !/^\d+$/.test(ch)) {
      fields.channelId.setAttribute('aria-invalid', 'true');
      showNotice('set.badCh');
      fields.channelId.focus();
      return;
    }
    const times = {};
    let badTime = null;
    for (const k of ['classStart', 'classEnd']) {
      times[k] = normTime(fields[k].value);
      setTimeInvalid(fields[k], times[k] == null);
      if (times[k] == null && !badTime) badTime = fields[k];
    }
    if (badTime) { badTime.focus(); return; }
    const prev = app.settings;
    const next = sanitize({
      ...prev,
      channelId: ch,
      readKey: fields.readKey.value,
      pollSec: fields.pollSec.value,
      threshold: fields.threshold.value,
      hysteresis: fields.hysteresis.value,
      estWatts: fields.estWatts.value,
      rate: fields.rate.value,
      costOffBelow: fields.costOffBelow.value,
      classStart: times.classStart,
      classEnd: times.classEnd,
    });
    if (next.channelId !== prev.channelId || next.readKey !== prev.readKey) {
      app.liveStore = [];
      app.live.status = 'idle';
    }
    if (app.pendingLive && next.channelId) next.mode = 'live';
    if (next.channelId !== prev.channelId || next.mode !== prev.mode) resetReference();
    app.settings = next;
    saveSettings();
    syncTimeFields(true);
    app.pendingLive = false;
    dialog.close();
    render();
    schedule();
  }

  // Main-screen class-time editors: validate, save, mirror into the dialog, re-render.
  // Runs on input, change and blur. `input` never flags a partial value; change/blur flag only that field.
  function onMainTimeEvent(e) {
    const type = e && e.type;
    const el = (e && e.target) || mainTime.classStart;
    const key = el === mainTime.classEnd ? 'classEnd' : 'classStart';
    const other = key === 'classStart' ? 'classEnd' : 'classStart';
    const mine = normTime(el.value);
    if (mine == null) {
      if (type !== 'input') setTimeInvalid(el, true);
      return;
    }
    setTimeInvalid(el, false);
    const theirs = normTime(mainTime[other].value);
    if (theirs == null) return;
    const vals = { [key]: mine, [other]: theirs };
    const changed = vals.classStart !== app.settings.classStart || vals.classEnd !== app.settings.classEnd;
    if (changed) {
      app.settings = sanitize({ ...app.settings, ...vals });
      saveSettings();
    }
    // Normalize unfocused fields (and the committed one on blur) to the saved HH:MM.
    ['classStart', 'classEnd'].forEach((k) => {
      const f = mainTime[k];
      if (f !== document.activeElement || (type === 'blur' && f === el)) {
        f.value = app.settings[k];
        setTimeInvalid(f, false);
      }
    });
    if (changed) {
      syncTimeFields();
      render();
    }
  }

  function trapFocus(e) {
    if (e.key !== 'Tab') return;
    const items = [...dialog.querySelectorAll('button, input, [tabindex]:not([tabindex="-1"])')].filter((el) => !el.disabled && el.offsetParent !== null);
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  // ---------- Controls ----------
  function setMode(mode) {
    if (mode === 'live' && !app.settings.channelId) {
      app.pendingLive = true;
      openSettings('set.needCh');
      return;
    }
    if (mode === effectiveMode()) return;
    app.settings.mode = mode;
    resetReference();
    saveSettings();
    if (mode === 'demo' && !app.demoStore.length) app.demoStore = generateDemo();
    if (mode === 'live') app.live.status = 'idle';
    app.lastUpdate = mode === 'demo' ? Date.now() : null;
    render();
    schedule();
  }

  function renderReference(rows) {
    const { ref, message } = app.tapo;
    const latest = rows.at(-1)?.tapo;
    $('tapoLatest').hidden = latest?.w == null;
    if (latest?.w != null) {
      putPair($('tapoLatest'), joinPairs(pair('tapo.latest'), ' (', pair(`tapo.${ref.source}`), ')', {
        ko: ` · ${fmtWatts(latest.w)} · ${kst(latest.t)} KST`,
        en: ` · ${fmtWatts(latest.w)} · ${kst(latest.t)} KST`,
      }));
    }
    $('clearTapo').hidden = !ref && !message;
    if (message) put('tapoStatus', `tapo.${message}`);
    else if (ref) put('tapoStatus', 'tapo.loaded', {
      source: lazy(`tapo.${ref.source}`), total: ref.total, invalid: ref.invalid,
      matches: rows.slice(-app.settings.count).filter((r) => r.tapo?.w != null).length,
    });
    else put('tapoStatus', 'tapo.help');
  }

  function resetReference() {
    app.tapo.generation++;
    app.tapo.controller?.abort();
    Object.assign(app.tapo, { controller: null, ref: null, message: null });
  }

  async function loadReference(source, read) {
    resetReference();
    const token = app.tapo.generation;
    const controller = new AbortController();
    Object.assign(app.tapo, { controller, message: 'loading' });
    render();
    try {
      const data = await read(controller.signal);
      if (token !== app.tapo.generation) return;
      app.tapo.ref = { ...data, source, total: data.samples.filter((s) => s.w != null).length };
      app.tapo.message = null;
    } catch {
      if (token !== app.tapo.generation) return;
      app.tapo.message = 'error';
    } finally {
      if (token === app.tapo.generation) {
        app.tapo.controller = null;
        render();
      }
    }
  }

  function bind() {
    document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
    document.querySelectorAll('[data-lang-opt]').forEach((b) => b.addEventListener('click', () => setLang(b.dataset.langOpt)));

    document.querySelectorAll('[data-count]').forEach((b) => b.addEventListener('click', () => {
      const c = Number(b.dataset.count);
      if (c === app.settings.count) return;
      app.settings.count = c;
      saveSettings();
      render();
      if (effectiveMode() === 'live') pollLive();
    }));

    // Arrow keys move between options in a segmented control, like native radios
    document.querySelectorAll('.segmented').forEach((group) => group.addEventListener('keydown', (e) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!step) return;
      const btns = [...group.querySelectorAll('.segmented__btn')];
      const i = btns.indexOf(document.activeElement);
      if (i < 0) return;
      const next = btns[(i + step + btns.length) % btns.length];
      next.focus(); next.click(); e.preventDefault();
    }));

    $('tgManual').addEventListener('click', () => {
      const rows = deriveRows();
      const last = rows[rows.length - 1];
      if (last && last.on && !isStale(last) && effectiveMode() === 'live' && !app.sim && app.tg.status !== 'sending') postTelegram(last, onMinutes(rows));
    });
    $('simToggle').addEventListener('change', (e) => { app.sim = e.target.checked; render(); });
    document.querySelectorAll('[data-alert-filter]').forEach((b) => b.addEventListener('click', () => {
      app.alertFilter = b.dataset.alertFilter === 'all' ? 'all' : 'active';
      renderAlerts();
    }));
    $('exportCsv').addEventListener('click', exportCsv);
    $('tapoFile').addEventListener('change', (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      loadReference('csv', async () => {
        if (file.size > 2_000_000) throw new Error('size');
        return TapoReference.loadCsv(await file.text());
      });
    });
    $('clearTapo').addEventListener('click', () => { resetReference(); render(); });
    $('tapoChannelForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const channel = $('tapoChannel').value.trim().replace(/^0+(?=\d)/, '');
      const key = $('tapoReadKey').value.trim();
      $('tapoReadKey').value = '';
      if (!/^\d+$/.test(channel)) return;
      if (channel === app.settings.channelId.replace(/^0+(?=\d)/, '')) {
        resetReference();
        app.tapo.message = 'same';
        render();
        return;
      }
      loadReference('channel', async (signal) => {
        const url = new URL(`https://api.thingspeak.com/channels/${channel}/feeds.json`);
        url.searchParams.set('results', '600');
        if (key) url.searchParams.set('api_key', key);
        const response = await fetch(url, { method: 'GET', signal, cache: 'no-store' });
        if (!response.ok) throw new Error('response');
        return TapoReference.loadFeeds(await response.json());
      });
    });

    $('openSettings').addEventListener('click', () => openSettings());
    $('closeSettings').addEventListener('click', closeSettings);
    $('cancelSettings').addEventListener('click', closeSettings);
    $('resetSettings').addEventListener('click', () => { fillForm(DEFAULTS); fields.channelId.focus(); });
    $('settingsForm').addEventListener('submit', onSettingsSubmit);
    [mainTime.classStart, mainTime.classEnd].forEach((f) => {
      ['input', 'change', 'blur'].forEach((n) => f.addEventListener(n, onMainTimeEvent));
    });
    fields.threshold.addEventListener('input', updateRuleHint);
    fields.hysteresis.addEventListener('input', updateRuleHint);
    fields.costOffBelow.addEventListener('input', updateRuleHint);
    dialog.addEventListener('keydown', trapFocus);
    dialog.addEventListener('cancel', () => { app.pendingLive = false; }); // Esc
    dialog.addEventListener('close', () => { if (app.lastFocus && app.lastFocus.focus) app.lastFocus.focus(); });
    dialog.addEventListener('click', (e) => { if (e.target === dialog) closeSettings(); }); // backdrop click

    // Keep the duration and "Updated … ago" fresh between polls
    setInterval(() => {
      const rows = deriveRows();
      const last = rows[rows.length - 1];
      const stale = isStale(last);
      if (stale && !$('afterHoursBanner').hidden) { render(); return; }
      const waste = !$('afterHoursBanner').hidden;
      if (last) {
        renderHeader(rows, last, waste, stale);
        renderKpis(rows, last, waste, stale);
      }
      renderTimeline(rows); // moves the "now" marker
    }, 5000);

    setInterval(renderClock, 1000);
  }

  // ---------- Boot ----------
  function boot() {
    applyLang();
    app.charts = initCharts();
    bind();
    syncTimeFields(true);
    // Presentation / screenshot deep-links (query string, no network, never sends Telegram):
    //   ?sim=1          Simulate after-hours (after-hours alert shows)
    //   ?demoTemp=26    demo mode only: every demo temperature reads 26 C, so the 24 C warning shows
    //   ?demoStale=1    demo mode only: the demo's newest sample is ~10 min old, so the stale state shows
    //   ?settings=1     open the settings dialog on load
    // demoTemp and demoStale are ignored in live mode.
    const q = new URLSearchParams(location.search);
    if (effectiveMode() === 'demo') {
      const raw = q.get('demoTemp');
      const dt = raw == null || raw.trim() === '' ? NaN : Number(raw);
      if (Number.isFinite(dt)) app.demoTemp = clamp(dt, -20, 60);
      app.demoStale = q.get('demoStale') === '1';
    }
    app.demoStore = generateDemo();
    fetchTgStatus();
    if (effectiveMode() === 'demo') app.lastUpdate = Date.now();
    if (q.get('sim') === '1') app.sim = true;
    renderClock();
    render();
    schedule();
    if (q.get('settings') === '1') openSettings();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
