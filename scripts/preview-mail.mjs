// Static examples using the same functions as the server. Links are inert in the preview.
import fs from 'node:fs';
import { makeOrderMail, makeHistoryMail } from '../server/mirayOrderMail.js';
const samples = {};
for (const locale of ['ru', 'en']) {
  const mock = { orderCode:'MR-1043', locale, totalCents:2999, currency:'USD', paymentMethod:'paypal',
    paymentLinkSnapshot:{amountMode:'manual'}, paymentState:'awaiting_payment',
    items:[{beatTitle:'WHO IS', licenseName:'MP3 Lease'}] };
  const en = locale === 'en';
  const orderUrl = '#order', historyUrl = '#history';
  const downloads = [{title: 'WHO IS',detail:'MP3 Lease',links:[{label:'MP3', url:'#mp3'},
    {label:en?'PDF license':'PDF-лицензия',url:'#pdf'}]}];
  samples[locale] = [
    makeOrderMail(mock,'order_created',{orderUrl}),
    makeOrderMail({...mock,paymentState:'awaiting_link'},'order_created',{orderUrl}),
    makeOrderMail(mock,'link_assigned',{historyUrl}),
    makeOrderMail({...mock,infoRequestMessage:en?'Please send a clearer receipt.':'Пришлите, пожалуйста, более чёткий снимок чека.'},'request_info',{historyUrl}),
    makeOrderMail({...mock,paymentState:'paid'},'delivery',{historyUrl, downloads}),
    makeHistoryMail({locale,code:'123456',historyUrl}),
  ].map(({html,subject}) => ({body:html.split(/<body[^>]*>/)[1].split('</body>')[0].replace(/href="[^"]*"/g,'aria-disabled="true"'),subject}));
}
const html = `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>MIRAY · Письма магазина</title>
<style>
*{box-sizing:border-box}body{color:#f9edda;margin:0;font:15px Arial,sans-serif;background:#0d0a09}
main{width:min(980px,100%);margin:auto;padding:32px 22px}
header,nav,.toggle{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap}
header{border-bottom:1px solid #54382e;padding-bottom:19px;margin-bottom:28px}
h1{font-size:23px;margin:0;letter-spacing:-.7px}b{color:#e6482f}
button{color:#e8d8c6;background:#1a1412;cursor:pointer;border:1px solid #52372c;border-radius:4px;padding:10px 12px;font:700 13px Arial}
button[aria-pressed=true]{background:#401c16;border-color:#d15e41;color:#fff4db}
button:hover{border-color:#e2af79}button:focus-visible{outline:2px solid #ffca7b}
section{display:grid;grid-template-columns:235px minmax(0,1fr);gap:30px}
nav{display:grid;grid-template-columns:1fr;gap:9px}nav button{display:flex;align-items:center;text-align:left;gap:11px;width:100%;padding:15px 10px}
nav span{color:#edb372;font:12px monospace}
small{font:12px/1.6 monospace;letter-spacing:1px;color:#edb372}
aside p{font-size:13px;color:#beaa98;line-height:1.55}
.pane{min-width:0}.meta{padding-bottom:11px;display:flex;align-items:center;gap:10px;justify-content:space-between;flex-wrap:wrap}
#subject{color:#ebdac4;line-height:1.45;font-weight:600;overflow-wrap:anywhere}
article{width:100%;max-width:600px;margin:0 auto}article.narrow{max-width:340px}article a{cursor:default}
@media(max-width:720px){main{padding:18px 10px}header{margin-bottom:15px;padding-bottom:14px}section{display:block}nav{grid-template-columns:repeat(2,minmax(0,1fr));gap:5px}nav button{font-size:12px;padding:10px 7px;gap:5px;min-height:44px}h1{font-size:18px}.meta{padding:12px 0 0}.meta button{display:none}aside p{margin:10px 0}article>table>tbody>tr>td{padding:12px 0!important}}
</style>
<main><header><h1>MIRAY<b>.</b> &nbsp; Письма магазина</h1><div class="toggle"><button id="ru" aria-pressed="true">RU</button><button id="en" aria-pressed="false">EN</button></div></header>
<section><aside><nav aria-label="Примеры"></nav><p id="note"></p><p>Демонстрационные данные. Кнопки внутри писем отключены.</p></aside>
<div class="pane"><div class="meta"><small>ТЕМА ПИСЬМА</small><button id="size" aria-pressed="false">На телефоне</button></div>
<div id="subject" aria-live="polite"></div><article></article></div></section></main>
<script>
const letters=${JSON.stringify(samples).replace(/</g,'\\u003c')};
const names=['Заказ создан','Запрос ссылки','Ссылка готова','Уточнение','Файлы готовы','Код доступа'];
const notes=['Основной сценарий. Ссылка уже на странице заказа. Достаточно одного письма.','Резервный сценарий, когда подходящих реквизитов нет.','Только для ручной выдачи или замены ссылки. Первая ссылка на заказ продолжает работать.','Если для проверки платежа нужны дополнительные данные.','Только после подтверждения владельцем и подготовки комплекта.','Для входа в «Мои заказы» без регистрации.'];
let language='ru',index=0;
const el=s=>document.querySelector(s);
function show(){
  const item=letters[language][index];
  el('article').innerHTML=item.body;el('article').lang=language;
  el('#subject').textContent=item.subject;el('#note').textContent=notes[index];
  for(const btn of el('.toggle').children)btn.setAttribute('aria-pressed',String(btn.id===language));
  [...el('nav').children].forEach((btn,i)=>btn.setAttribute('aria-pressed',String(index===i)));
}
for(const button of el('.toggle').children) button.onclick=()=>{language=button.id;show()};
names.forEach((name,i)=>{const btn=document.createElement('button');btn.innerHTML='<span>0'+(i+1)+'</span>'+name;btn.onclick=()=>{index=i;show()};el('nav').append(btn)});
el('#size').onclick=()=>{const r=el('article').classList.toggle('narrow');el('#size').setAttribute('aria-pressed',String(r));el('#size').textContent=r?'На компьютере':'На телефоне'};
show();
</script></html>`;
fs.writeFileSync(process.argv[2] || 'MIRAY-Mail-Preview.html',html);
