const $=(s,root=document)=>root.querySelector(s);
const $$=(s,root=document)=>[...root.querySelectorAll(s)];
const toast=$('#toast');
let toastTimer;
function notify(message){toast.textContent=message;toast.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>toast.classList.remove('show'),1800)}
async function copyText(text){try{await navigator.clipboard.writeText(text);notify('已复制到剪贴板')}catch{const area=document.createElement('textarea');area.value=text;document.body.append(area);area.select();document.execCommand('copy');area.remove();notify('已复制到剪贴板')}}
$('#copyHash')?.addEventListener('click',()=>copyText($('#hashValue').textContent.trim()));
$('#copyCommand')?.addEventListener('click',()=>copyText('powershell -ExecutionPolicy Bypass -File .\\install.ps1'));

const themes=[
 ['清透蓝白','#4d83c8','#f5f8fc'],['樱花','#d94f86','#fff6fa'],['午夜','#526c9b','#f0f3fa'],['竹青','#258d66','#f1f8f2'],['极光','#0e9aab','#eff9fa'],['咖啡','#98653f','#faf5ef'],['海盐','#1794ad','#f0f9fa'],['石墨','#697889','#f4f6f7'],['墨玉','#1f8a70','#eff8f4'],['暮山','#4a5ec9','#f3f3fc'],['晨雾','#5a8a80','#f1f7f5'],['青柠','#6aa32c','#f6faef'],['银河','#5b6cff','#f3f4ff'],['宣纸','#b07a3c','#faf6ee']
];
$$('.skin-option').forEach(btn=>btn.addEventListener('click',()=>{
  const n=Number(btn.dataset.skin),[name,color,bg]=themes[n];
  $$('.skin-option').forEach(x=>x.classList.toggle('active',x===btn));
  $('#skinCount').textContent=String(n+1).padStart(2,'0')+' / 14';
  $('#skinPreview').style.setProperty('--skin',color);
  $('#skinPreview').style.background=bg;
  $('.skin-preview-main strong').textContent=name;
}));

const tabData={
 basic:{en:'01 / BASIC',title:'基础',desc:'决定输入法启动时的默认行为。',rows:[['默认输入模式','启动时进入全拼或双拼','seg'],['中英切换','轻按 Shift 切换中英文','key'],['候选数量','候选窗中显示的候选个数','select'],['启动时启用','登录 Windows 后自动可用','toggle']]},
 appearance:{en:'02 / APPEARANCE',title:'外观',desc:'候选窗的每一像素，都可以自己决定。',rows:[['候选窗主题','选择一套喜欢的视觉风格','select'],['圆角大小','调整候选窗边缘弧度','value'],['窗口透明度','让候选窗更自然地融入桌面','value'],['跟随光标','候选窗贴近当前输入位置','toggle']]},
 habits:{en:'03 / HABITS',title:'输入习惯',desc:'让引擎适应你的节奏，而不是反过来。',rows:[['长句输入','将整串拼音切分为词组再组合','toggle'],['中英文混输','无中文候选时保留原样英文','toggle'],['拼音纠错','模糊音规则参与二次检索','toggle'],['用户词频学习','根据使用习惯调整候选顺序','toggle']]},
 advanced:{en:'04 / ADVANCED',title:'高级',desc:'给需要更多控制的人，留一扇后门。',rows:[['低内存模式','输入法停用时释放词库缓存','toggle'],['调试日志','记录输入服务运行信息','toggle'],['配置目录','查看本地配置文件位置','path'],['高 DPI 适配','按系统缩放比例绘制界面','toggle']]},
 lexicon:{en:'05 / LEXICON',title:'词库',desc:'7 万条系统词，加上只属于你的那一部分。',rows:[['系统词条','内置常用中文词库','count'],['用户词库','你添加与学习的词语','count'],['自定义短语','常用短语与快捷表达','count'],['词库管理','导入、导出与恢复','actions']]},
 shortcuts:{en:'06 / SHORTCUTS',title:'快捷键',desc:'常用动作，保持在手指记得住的位置。',rows:[['中 / 英切换','切换中文与英文输入状态','Shift'],['简 / 繁切换','切换简体与繁体中文','Ctrl + Shift + F'],['候选翻页','向前 / 向后翻页',', / .'],['取消组字','取消当前拼音组合','Esc']]},
 about:{en:'07 / ABOUT',title:'关于',desc:'版本、更新与一点点自我说明。',rows:[['当前版本','墨竹输入法 Windows x64','v1.2.0'],['技术架构','原生文本服务框架','TSF / C++20'],['更新检查','客户端可检查最新版本','check'],['项目反馈','欢迎提交建议与问题','feedback']]}
};
function rowControl(type,i){
 if(type==='seg')return '<div class="segmented"><button class="selected">全拼</button><button>双拼</button></div>';
 if(type==='key'||type==='Shift'||type==='Ctrl + Shift + F'||type===', / .'||type==='Esc')return `<kbd>${type==='key'?'Shift':type}</kbd>`;
 if(type==='select')return '<div class="fake-select">默认 <span>⌄</span></div>';
 if(type==='toggle')return `<span class="toggle ${i%2===0?'on':''}"></span>`;
 if(type==='value')return '<div class="fake-select">14 px</div>';
 if(type==='path')return '<code class="fake-select">%APPDATA%\\Mozhu</code>';
 if(type==='count')return `<b style="color:#477a61">${i===0?'70,000':i===1?'128':'12'}</b>`;
 if(type==='actions')return '<div class="segmented"><button>导入</button><button>导出</button></div>';
 if(type==='check')return '<span class="toggle on"></span>';
 if(type==='feedback')return '<kbd>↗</kbd>';
 // 其余类型本身就是要在右侧显示的静态值（版本号、架构等）
 return `<kbd>${type}</kbd>`;
}
function renderTab(key){
 const d=tabData[key];
 $('#settingsContent').innerHTML=`<div class="settings-content-heading"><div><small>${d.en}</small><h3>${d.title}</h3><p>${d.desc}</p></div><span class="settings-icon">◈</span></div>`+
 d.rows.map((r,i)=>`<div class="setting-row"><div><b>${r[0]}</b><span>${r[1]}</span></div>${rowControl(r[2],i)}</div>`).join('')+
 '<div class="settings-hint"><span>✳</span> 设置预览为官网交互示意，不会修改本机输入法配置。</div>';
}
$$('.setting-tab').forEach(btn=>btn.addEventListener('click',()=>{
 $$('.setting-tab').forEach(x=>x.classList.toggle('active',x===btn));renderTab(btn.dataset.tab);
}));
$$('.segmented button').forEach(btn=>btn.addEventListener('click',()=>{const group=btn.parentElement;$$('button',group).forEach(x=>x.classList.toggle('selected',x===btn))}));

const menu=$('.main-nav'),menuBtn=$('.menu-toggle');
menuBtn?.addEventListener('click',()=>{const open=menu.classList.toggle('open');menuBtn.setAttribute('aria-expanded',String(open))});
$$('.main-nav a').forEach(a=>a.addEventListener('click',()=>{menu.classList.remove('open');menuBtn?.setAttribute('aria-expanded','false')}));
