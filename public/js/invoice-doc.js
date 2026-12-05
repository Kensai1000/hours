import { html } from './lib.js';
import { money, qty } from './format.js';

const L = {
  en: { invoice: 'Invoice', billTo: 'Bill to', date: 'Date', due: 'Due', onReceipt: 'Due on receipt', desc: 'Description', qty: 'Qty', rate: 'Rate', amount: 'Amount', subtotal: 'Subtotal', discount: 'Discount', total: 'Total', amountDue: 'Amount due', amountPaid: 'Paid', void: 'VOID', paid: 'PAID', hours: 'Hours' },
  de: { invoice: 'Rechnung', billTo: 'Rechnung an', date: 'Datum', due: 'Fällig', onReceipt: 'Sofort fällig', desc: 'Beschreibung', qty: 'Menge', rate: 'Preis', amount: 'Betrag', subtotal: 'Zwischensumme', discount: 'Rabatt', total: 'Gesamt', amountDue: 'Rechnungsbetrag', amountPaid: 'Bezahlt', void: 'STORNIERT', paid: 'BEZAHLT', hours: 'Stunden' },
};
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function docDate(iso, language) {
  const [y, m, d] = iso.split('-').map(Number);
  return language === 'de' ? `${String(d).padStart(2, '0')}.${String(m).padStart(2, '0')}.${y}` : `${EN_MONTHS[m - 1]} ${d}, ${y}`;
}

/** The invoice as it is printed. Always light, independent of the app theme. */
export function InvoiceDocument({ invoice, business, client }) {
  const t = L[invoice.language] || L.en;
  const sender = [business.address, business.phone, business.email].filter(Boolean).join('\n');
  return html`
    <article class="doc">
      <div class="doc-band"></div>
      <div class="doc-top">
        <div>
          <div class="doc-biz">${business.name}</div>
          ${sender && html`<div class="doc-sender">${sender}</div>`}
        </div>
        <div class="doc-kind">
          <div class="doc-kind-label">${t.invoice}</div>
          <div class="doc-no">${invoice.number}</div>
          ${invoice.status === 'void' && html`<div class="doc-void">${t.void}</div>`}
        </div>
      </div>
      <dl class="doc-meta">
        <div><dt>${t.billTo}</dt><dd><b>${client.name}</b>${'\n'}${[client.address, client.email].filter(Boolean).join('\n')}</dd></div>
        <div><dt>${t.date}</dt><dd>${docDate(invoice.issue_date, invoice.language)}</dd></div>
        <div><dt>${t.due}</dt><dd>${invoice.due_date === invoice.issue_date ? t.onReceipt : docDate(invoice.due_date, invoice.language)}</dd></div>
        <div class="doc-due"><dt>${invoice.status === 'paid' ? t.amountPaid : t.amountDue}</dt><dd>${money(invoice.total_cents)}</dd></div>
      </dl>
      <table class="doc-table">
        <thead><tr><th>${t.desc}</th><th>${t.qty}</th><th>${t.rate}</th><th>${t.amount}</th></tr></thead>
        <tbody>
          ${invoice.items.map((it, i) => html`
            <tr key=${i}>
              <td class="doc-item"><b>${it.title}</b>${it.detail && html`<span>${it.detail}</span>`}</td>
              <td>${qty(it.quantity)}</td>
              <td>${money(it.unit_cents)}</td>
              <td>${money(it.amount_cents)}</td>
            </tr>`)}
        </tbody>
      </table>
      <div class="doc-totals">
        ${invoice.discount_cents > 0 && html`
          <div><span>${t.subtotal}</span><span>${money(invoice.subtotal_cents)}</span></div>
          <div><span>${t.discount}</span><span>− ${money(invoice.discount_cents)}</span></div>`}
        <div class="grand"><span>${t.total}</span><span>${money(invoice.total_cents)}</span></div>
      </div>
      ${invoice.message && html`<div class="doc-msg">${invoice.message}</div>`}
    </article>`;
}
