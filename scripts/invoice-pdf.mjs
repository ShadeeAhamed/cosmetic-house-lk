import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

function clean(value, max=180) { return String(value ?? "").replace(/[\\r\\n\\t]+/g," ").replace(/[^\\x20-\\x7e]/g,"?").slice(0,max); }
function escapePdf(value) { return clean(value).replace(/\\/g,"\\\\").replace(/\(/g,"\\(").replace(/\)/g,"\\)"); }
function money(value) { return `LKR ${Number(value || 0).toLocaleString("en-LK",{maximumFractionDigits:2})}`; }

export function createInvoicePdf(invoice, order) {
  const customer = order.customer || {};
  const items = Array.isArray(order.items) ? order.items : [];
  const rows = [
    ["COSMETIC HOUSE LK", 18, 754, true],
    ["cosmetichouse.com.lk", 9, 736, false],
    ["INVOICE", 22, 688, true],
    [`Invoice: ${invoice.invoiceNumber}`, 10, 660, true],
    [`Order: ${order.id}`, 10, 642, false],
    [`Date: ${new Date(invoice.generatedAt).toISOString().slice(0,10)}`, 10, 624, false],
    ["BILL TO", 10, 590, true],
    [customer.name || "Customer", 10, 572, false],
    [customer.phone || "", 9, 556, false],
    [customer.email || "", 9, 542, false],
    [customer.address || customer.city || "", 9, 528, false],
    ["ITEM", 9, 488, true],
    ["QTY", 9, 488, true, 390],
    ["UNIT PRICE", 9, 488, true, 450],
    ["AMOUNT", 9, 488, true, 540],
  ];
  let y=468;
  for (const item of items.slice(0,18)) {
    const qty=Math.max(1,Number(item.quantity||1));
    const price=Math.max(0,Number(item.price||0));
    rows.push([clean(item.name||"Product",52),9,y,false]);
    rows.push([String(qty),9,y,false,390]);
    rows.push([money(price),9,y,false,450]);
    rows.push([money(qty*price),9,y,false,540]);
    y-=19;
  }
  y-=16;
  const subtotal=Number(order.subtotal ?? items.reduce((sum,item)=>sum+Number(item.price||0)*Number(item.quantity||1),0));
  const delivery=Math.max(0,Number(order.delivery||0));
  const discount=Math.max(0,Number(order.discount||0));
  const total=Math.max(0,Number(order.total ?? subtotal+delivery-discount));
  rows.push(["Subtotal",10,y,false,430], [money(subtotal),10,y,false,540]); y-=18;
  rows.push(["Delivery",10,y,false,430], [money(delivery),10,y,false,540]); y-=18;
  rows.push(["Discount",10,y,false,430], [money(discount),10,y,false,540]); y-=24;
  rows.push(["TOTAL",13,y,true,430], [money(total),13,y,true,540]); y-=42;
  rows.push(["Thank you for shopping with Cosmetic House LK.",9,y,false]);
  rows.push(["Black and white invoice with the signature magenta accent.",8,y-14,false]);
  const commands = ["0 0 0 rg"];
  commands.push("q 1 0 0 1 36 0 cm 0.95 0.08 0.55 rg 0 744 540 3 re f Q");
  for (const [value,size,top,bold,x=36] of rows) {
    const color = bold && (value==="COSMETIC HOUSE LK" || value==="TOTAL") ? "0.02 0.02 0.02" : "0.12 0.12 0.12";
    commands.push(`BT /F${bold? "2":"1"} ${size} Tf ${color} rg 1 0 0 1 ${x} ${top} Tm (${escapePdf(value)}) Tj ET`);
  }
  commands.push("0.95 0.08 0.55 RG 0.8 w 36 504 m 576 504 l S");
  const stream=commands.join("\n");
  const objects=[
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`
  ];
  let pdf="%PDF-1.4\n";
  const offsets=[0];
  for(let i=0;i<objects.length;i++){offsets.push(Buffer.byteLength(pdf));pdf+=`${i+1} 0 obj\n${objects[i]}\nendobj\n`;}
  const xref=Buffer.byteLength(pdf);
  pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`;
  for(const offset of offsets.slice(1))pdf+=`${String(offset).padStart(10,"0")} 00000 n \n`;
  pdf+=`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf,"binary");
}

export class InvoiceFileStore {
  constructor({directory="data/invoices"}={}) { this.directory=resolve(directory); }
  filename(invoiceId) {
    if (!/^[A-Za-z0-9_-]{8,80}$/.test(String(invoiceId||""))) throw new Error("Invalid invoice ID.");
    return `${invoiceId}.pdf`;
  }
  async write(invoiceId,buffer) {
    const name=this.filename(invoiceId);
    await mkdir(this.directory,{recursive:true});
    const target=resolve(this.directory,name);
    if(dirname(target)!==this.directory) throw new Error("Invalid invoice path.");
    await writeFile(target,buffer,{flag:"wx",mode:0o600});
    return name;
  }
  async readFileName(fileName) {
    const match=String(fileName||"").match(/^([A-Za-z0-9_-]{8,80})\\.pdf$/);
    if(!match) throw new Error("Invalid stored invoice filename.");
    return this.read(match[1]);
  }
  async read(invoiceId) {
    const name=this.filename(invoiceId);
    return readFile(resolve(this.directory,name));
  }
}
