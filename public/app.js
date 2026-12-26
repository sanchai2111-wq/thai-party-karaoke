/* THAI PARTY KARAOKE 2027 — client */
const socket = io();
const $ = id => document.getElementById(id);
const isHost = new URLSearchParams(location.search).get('host') === '1';
let isAdmin = false, state = {queue:[],current:null,playing:false}, player = null, playerReady = false, lastVideo = null;
if (isHost) $('hostControls').classList.remove('hidden');
const joinUrl = location.origin + '/';
$('qr').src = '/qr?data=' + encodeURIComponent(joinUrl);

function render(s) {
  state = s;
  $('queueCount').textContent = s.queue.length;
  $('queue').innerHTML = s.queue.length ? s.queue.map((song,i)=>`
    <div class="song"><span class="song-no">${String(i+1).padStart(2,'0')}</span><div class="song-info"><strong>${escapeHtml(song.title)}</strong><small>ขอโดย ${escapeHtml(song.nickname)}</small></div>${isAdmin ? `<button class="remove" data-remove="${song.id}" aria-label="ลบเพลง">✕</button>` : ''}</div>`).join('') : '<div class="empty">ยังไม่มีเพลงในคิว<br>เป็นคนแรกที่เลือกเพลงเลย!</div>';
  $('singer').textContent = s.current ? s.current.nickname : 'ยังไม่มีเพลง';
  $('playStatus').textContent = s.current ? (s.playing ? 'กำลังเล่น' : 'หยุดชั่วคราว') : 'รอเพลงถัดไป';
  $('videoEmpty').style.display = s.current ? 'none' : 'flex';
  if (s.current && playerReady && s.current.video_id !== lastVideo) {
    lastVideo = s.current.video_id;
    player.loadVideoById(s.current.video_id);
    if (!s.playing) player.pauseVideo();
  } else if (s.current && playerReady) {
    if (s.playing && player.getPlayerState() !== 1) player.playVideo();
    if (!s.playing && player.getPlayerState() === 1) player.pauseVideo();
  }
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
socket.on('state', render);
window.onYouTubeIframeAPIReady = function() {
  if (!isHost) return; // Only the big-screen host owns YouTube playback.
  player = new YT.Player('player', { videoId:'', playerVars:{autoplay:1,controls:1,rel:0,playsinline:1,modestbranding:1}, events:{
    onReady:()=>{playerReady=true;if(state.current){lastVideo=state.current.video_id;player.loadVideoById(state.current.video_id);if(!state.playing)player.pauseVideo();}},
    onStateChange:e=>{if(e.data===YT.PlayerState.ENDED && isAdmin) command('ended');}
  }});
};
function command(name,payload={}) { socket.emit('admin:command',name,payload,result=>{if(!result?.ok) alert(result?.message || 'ดำเนินการไม่สำเร็จ');}); }
$('songForm').addEventListener('submit',e=>{
  e.preventDefault();
  const nickname=$('nickname').value.trim(), url=$('songUrl').value.trim();
  socket.emit('song:add',{nickname,url},result=>{
    $('message').textContent=result?.message || 'ส่งคำขอไม่สำเร็จ';
    $('message').style.color=result?.ok?'#27e7f5':'#ff8cae';
    if(result?.ok) $('songUrl').value='';
  });
});
$('hostLogin').addEventListener('click',()=>{
  const password=prompt('กรอกรหัสผ่านผู้จัดงาน');
  if(password===null)return;
  socket.emit('admin:login',password,result=>{
    if(result?.ok){isAdmin=true;$('hostControls').classList.remove('hidden');render(state);alert('เข้าสู่โหมดผู้จัดงานแล้ว');}
    else alert(result?.message || 'เข้าสู่ระบบไม่สำเร็จ');
  });
});
$('hostControls').addEventListener('click',e=>{const c=e.target.dataset.command;if(c)command(c);});
$('queue').addEventListener('click',e=>{const id=e.target.dataset.remove;if(id)command('remove',{id});});
$('nickname').value=localStorage.getItem('tpknickname')||'';
$('nickname').addEventListener('change',()=>localStorage.setItem('tpknickname',$('nickname').value.trim()));
if(isHost){document.body.classList.add('host-mode');document.title='จอหลัก • THAI PARTY KARAOKE 2027';}
