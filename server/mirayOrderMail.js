import { escapeHtml as esc } from './security.js';
import { formatMoneyCents } from './exchange.js';

const mono = "'Courier New',monospace";
const sans = 'Arial,Helvetica,sans-serif';
const gold = '#e9bd7a';
const cream = '#fff2de';
const table = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';
const clean = value => String(value ?? '').replace(/[\r\n]+/g, ' ').trim();

// Tape-deck meter drawn with ordinary email cells. No external images or fonts.
function meter() {
  const ticks = Array.from({ length: 22 }, (_, i) =>
    `<td width="3" height="10" bgcolor="${i > 17 ? '#df4b33' : i > 12 ? '#ce995a' : '#836447'}"></td><td width="2"></td>`
  ).join('');
  return `<table ${table} aria-hidden="true"><tr>${ticks}</tr></table>`;
}

function mailFrame({ locale, id, heading, preheader, copy, total, amountLabel, rows = [], button, footer, passcode }) {
  const itemRows = rows.map(row => `<tr>
    <td style="border-top:1px dashed #634735;padding:14px 0;word-break:break-word">
      <strong style="font:700 17px/23px ${sans};color:${cream}">${esc(row.title)}</strong>
      ${row.detail ? `<div style="font:14px/21px ${sans};color:#d7c3ae">${esc(row.detail)}</div>` : ''}
      ${(row.links || []).map(({url, label}) =>
        `<a href="${esc(url)}" style="display:inline-block;margin:8px 14px 0 0;padding:5px 0;color:${gold};text-decoration:underline;font:700 14px/22px ${sans}">${esc(label)}</a>`
      ).join('')}
    </td></tr>`).join('');
  const html = `<!DOCTYPE html>
<html lang="${locale === 'en' ? 'en' : 'ru'}"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(heading)}</title></head>
<body bgcolor="#0d0a09" style="background:#0d0a09;margin:0;padding:0">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;opacity:0;overflow:hidden;mso-hide:all">${esc(preheader)}</div>
<table ${table} width="100%" bgcolor="#0d0a09"><tr><td align="center" style="padding:20px 10px">
<!--[if mso]><table role="presentation" width="560"><tr><td><![endif]-->
<table ${table} width="100%" align="center" bgcolor="#191210" style="width:100%;max-width:560px;border:1px solid #553729;border-top:3px solid ${gold};border-radius:5px;table-layout:fixed">
<tr><td bgcolor="#311614" style="padding:21px 20px 17px;border-bottom:1px solid #553729">
<table ${table} width="100%"><tr><td style="font:900 24px/26px ${sans};color:${cream};letter-spacing:-1px">MIRAY<span style="color:#f05940">.</span></td>
<td align="right" style="font:700 14px/21px ${mono};color:${gold}">${esc(id)}</td></tr>
<tr><td style="padding-top:6px;color:${gold};font:11px/16px ${mono};letter-spacing:2px">BEAT STORE</td><td align="right" style="padding-top:6px">${meter()}</td></tr></table>
</td></tr>
<tr><td style="padding:22px 20px 0">
<h1 style="font:700 26px/31px ${sans};color:${cream};letter-spacing:-0.6px;margin:0 0 12px">${esc(heading)}</h1>
${copy.filter(Boolean).map(p => `<p style="font:15px/23px ${sans};color:#e4d4c2;word-break:break-word;margin:0 0 15px">${esc(p)}</p>`).join('')}
${passcode ? `<div style="font:700 30px/42px ${mono};color:${gold};letter-spacing:6px;margin:8px 0 16px">${esc(passcode)}</div>` : ''}
<table ${table} width="100%" style="table-layout:fixed">${itemRows}
${total ? `<tr><td style="padding:15px 0 19px;border-top:1px dashed #634735">
<table ${table} width="100%"><tr>
<td style="font:14px/20px ${sans};color:#dfc5ac;padding-right:6px">${esc(amountLabel)}</td>
<td align="right" style="font:700 22px/28px ${mono};color:${gold}">${esc(total)}</td>
</tr></table></td></tr>` : ''}
</table>
${button ? `<table ${table} width="100%"><tr>
<td align="center" bgcolor="#b72b1e" style="border-radius:4px;border:1px solid #de533a;mso-padding-alt:14px">
<a href="${esc(button.url)}" style="display:block;color:#fffbf1;padding:14px 10px;text-decoration:none;font:700 16px/22px ${sans}">${esc(button.label)} &nbsp;&#8594;</a>
</td></tr></table>` : ''}
</td></tr>
<tr><td style="padding:17px 20px 22px;font:13px/20px ${sans};color:#c8b3a0">${esc(footer)}</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
  const text = [
    `MIRAY STORE — ${id}`, heading, ...copy, passcode,
    ...rows.map(r => [r.title, r.detail, ...(r.links || []).map(l => l.label + ' — ' + l.url)].filter(Boolean).join('\n')),
    total && amountLabel + ' — ' + total,
    button && button.label + '\n' + button.url, footer,
  ].filter(Boolean).join('\n\n');
  return { subject: ['MIRAY', clean(id), clean(heading)].join(' · '), html, text };
}

function describeManualFormats(order, en) {
  const manualItems = (order.items || []).filter((it) => (it.deliveryPlan?.manualFiles || []).length > 0);
  if (manualItems.length === 0) return '';
  const parts = manualItems.map((it) => {
    const fmts = (it.deliveryPlan?.manualFiles || []).map((f) =>
      f === 'wav' ? (en ? 'master WAV' : 'мастер WAV') : f === 'stems' ? (en ? 'stems ZIP' : 'архив дорожек ZIP') : f.toUpperCase()
    );
    return `${it.beatTitle} (${fmts.join(en ? ' & ' : ' и ')})`;
  });
  return en
    ? `The producer will send separately to ${order.email}: ${parts.join('; ')}.`
    : `Продюсер отдельно отправит на ${order.email}: ${parts.join('; ')}.`;
}

// Never put an external payment URL in mail. A later notice can go through
// /my-orders without replacing the original guest token or storing it in plaintext.
export function makeOrderMail(order, kind, { orderUrl = '', historyUrl = '', downloads = [] } = {}) {
  const en = order.locale === 'en';
  const t = (ru, enStr) => en ? enStr : ru;
  const total = formatMoneyCents(order.totalCents, order.currency);
  const manualNote = describeManualFormats(order, en);
  const hasManual = Boolean(manualNote);
  const items = (order.items || []).map(item => ({ title: item.beatTitle, detail: item.licenseName }));
  const common = { id: order.orderCode, locale: order.locale, total, rows: items, amountLabel: t('Сумма заказа', 'Order total') };
  const button = orderUrl ? { url: orderUrl, label: t('Открыть заказ', 'Open order') }
    : historyUrl ? { url: historyUrl, label: t('Мои заказы', 'My orders') } : null;
  const back = t(
    'Откройте заказ из первого письма или войдите в «Мои заказы» по коду из почты.',
    'Use the order link in your first email or sign in to My orders with an email code.'
  );
  if (kind === 'delivery') {
    if (order.paymentState !== 'paid' || !downloads.length) throw new Error('Delivery requires a paid order and files.');
    return mailFrame({ ...common, rows: downloads,
      heading: hasManual
        ? t('MP3 и PDF-лицензия готовы', 'Your MP3 and PDF license are ready')
        : t('Файлы и лицензия готовы', 'Your files and license are ready'),
      preheader: hasManual
        ? t('Оплата подтверждена. MP3 и PDF доступны, дополнительные файлы отправит продюсер.',
            'Payment confirmed. MP3 and PDF are ready; the producer will send extra files separately.')
        : t('Оплата подтверждена. Скачайте покупку.', 'Payment confirmed. Download your purchase.'),
      copy: [
        hasManual
          ? t('Мы подтвердили оплату. Чистый MP3 и именная PDF-лицензия уже доступны для скачивания (ссылки действуют 48 часов).',
              'Payment confirmed. Your clean MP3 and personal PDF license are ready to download (links are valid for 48 hours).')
          : t('Мы подтвердили оплату. Скачайте файлы и именную PDF-лицензию в течение 48 часов.',
              'Payment confirmed. Download your files and personal PDF license within 48 hours.'),
        manualNote,
      ],
      amountLabel: t('Оплачено', 'Paid'), button,
      footer: t('Если ссылки истекут, восстановите доступ через «Мои заказы».', 'If the links expire, restore access in My orders.'),
    });
  }
  if (kind === 'request_info' || kind === 'reject') {
    const info = kind === 'request_info';
    const heading = info ? t('Нужно уточнение', 'We need more information') : t('Заказ отклонён', 'Order declined');
    return mailFrame({ ...common, heading, preheader: heading, button,
      copy: [clean(info ? order.infoRequestMessage : order.rejectReason), back],
      footer: t('Если у вас есть вопросы, обратитесь в поддержку на странице заказа.', 'For help, contact support on the order page.'),
    });
  }
  if (kind === 'order_created' && order.paymentState === 'awaiting_link') {
    return mailFrame({ ...common, heading: t('Запрос принят', 'Request received'), button,
      preheader: t('Сообщим, когда появится ссылка на оплату.', 'We’ll email you when your payment link is ready.'),
      copy: [t('Мы получили ваш заказ. Когда реквизиты появятся на странице заказа, пришлём письмо.',
        'We received your order. We’ll email you when payment details are available on the order page.')],
      footer: t('Сохраните это письмо для доступа к заказу.', 'Keep this email to access your order.'),
    });
  }
  if (kind === 'link_assigned') {
    return mailFrame({ ...common, heading: t('Реквизиты для оплаты готовы', 'Payment details are ready'), button,
      preheader: t('Проверьте реквизиты на странице заказа.', 'Check the details on your order page.'),
      copy: [t('Актуальные реквизиты уже на странице заказа.', 'Your order page now shows the latest payment details.'), back],
      footer: t('Если вы уже перевели деньги, не платите повторно.', 'If you have already paid, do not pay again.'),
    });
  }
  if (kind !== 'order_created' || order.paymentState !== 'awaiting_payment' || !orderUrl) {
    throw new Error('Unsupported order email state.');
  }
  const provider = order.paymentMethod === 'paypal' ? 'PayPal' : 'Stripe';
  const manual = order.paymentLinkSnapshot?.amountMode === 'manual';
  return mailFrame({ ...common, heading: t('Заказ готов к оплате', 'Your order is ready for payment'),
    preheader: t(`${total} · Реквизиты уже на странице заказа.`, `${total} · Payment details are on the order page.`),
    amountLabel: t('К оплате', 'Amount due'), button,
    copy: [
      manual ? t(`Откройте заказ, скопируйте сумму и введите её на странице ${provider}.`,
        `Open your order, copy the amount and enter it on ${provider}.`)
        : t(`Откройте заказ и проверьте сумму на странице ${provider} перед оплатой.`,
          `Open your order and check the amount on ${provider} before paying.`),
      t('После перевода вернитесь в заказ и нажмите «Я оплатил».', 'After payment, return to your order and select “I Paid”.')
    ],
    footer: hasManual
      ? t(
          `После подтверждения оплаты здесь откроются MP3 и PDF-лицензия. ${manualNote} Сохраните это письмо.`,
          `Once payment is confirmed, your MP3 and PDF license unlock on the order page. ${manualNote} Keep this email for access.`
        )
      : t('Файлы и PDF-лицензия откроются после подтверждения оплаты владельцем. Сохраните это письмо.',
          'Your files and PDF license unlock after the store owner confirms payment. Keep this email for access.'),
  });
}

export function makeHistoryMail({ locale, code, historyUrl, links }) {
  const en = locale === 'en';
  const heading = code ? (en ? 'Your sign-in code' : 'Код доступа') : (en ? 'Your orders' : 'Ваши заказы');
  return mailFrame({
    locale, id: en ? 'ACCESS' : 'ДОСТУП', heading, preheader: heading, passcode: code,
    copy: [code ? (en ? 'Use this code once within 10 minutes.' : 'Код действует 10 минут. Используйте его один раз.')
      : (en ? 'Use the links below to open your orders.' : 'Откройте заказы по обновлённым ссылкам.')],
    rows: (links || []).map(entry => ({ title: entry.label, links: [{url: entry.url, label: en ? 'Open order' : 'Открыть заказ'}] })),
    button: historyUrl ? { url: historyUrl, label: en ? 'My orders' : 'Мои заказы' } : null,
    footer: en ? 'If you did not request access, ignore this email.' : 'Если вы не запрашивали доступ, проигнорируйте это письмо.',
  });
}
