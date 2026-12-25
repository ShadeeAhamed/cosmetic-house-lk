import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

function clean(value, max=180) {
  return String(value ?? "").replace(/[\r\n\t]+/g," ").replace(/[^\x20-\x7e]/g,"?").slice(0,max);
}
function escapePdf(value) {
  return clean(value).replace(/\\/g,"\\\\").replace(/\(/g,"\\(").replace(/\)/g,"\\)");
}
function money(value) {
  return `LKR ${Number(value || 0).toLocaleString("en-LK",{maximumFractionDigits:2})}`;
}

export function createInvoicePdf(invoice, order) {
  const customer=order.customer||{};
  const items=Array.isArray(order.items)?order.items:[];
  const lines=[];
  const text=(value,size,x,y,bold=false)=>{
    lines.push(`BT /F${bold?"2":"1"} ${size} Tf 0.12 0.12 0.12 rg 1 0 0 1 ${x} ${y} Tm (${escapePdf(value)}) Tj ET`);
  };
  lines.push("q 1 0 0 1 36 0 cm 0.95 0.08 0.55 rg 0 744 540 3 re f Q");
  text("COSMETIC HOUSE LK",18,36,754,true);
  text("cosmetichouse.com.lk",9,36,736);
  text("INVOICE",22,36,688,true);
  text(`Invoice: ${invoice.invoiceNumber}`,10,36,660,true);
  text(`Order: ${order.id}`,10,36,642);
  text(`Date: ${new Date(invoice.generatedAt).toISOString().slice(0,10)}`,10,36,624);
  text("BILL TO",10,36,590,true);
  text(customer.name||"Customer",10,36,572);
  text(customer.phone||"",9,36,556);
  text(customer.email||"",9,36,542);
  text(customer.address||customer.city||"",9,36,528);
  lines.push("0.95 0.08 0.55 RG 0.8 w 36 504 m 576 504 l S");
  text("ITEM",9,36,488,true);
  text("QTY",9,390,488,true);
  text("UNIT PRICE",9,450,488,true);
  text("AMOUNT",9,540,488,true);
  let y=468;
  for (const item of items.slice(0,14)) {
    const qty=Math.max(1,Number(item.quantity||1));
    const price=Math.max(0,Number(item.price||0));
    text(clean(item.name||"Product",46),9,36,y);
    text(String(qty),9,390,y);
    text(money(price),9,450,y);
    text(money(qty*price),9,540,y);
    y-=19;
  }
  if(items.length>14) {
    text(`+ ${items.length-14} additional items - contact us for the full item list`,8,36,y);
    y-=18;
  }
  y-=10;
  const subtotal=Number(order.subtotal??items.reduce((sum,item)=>sum+Number(item.price||0)*Number(item.quantity||1),0));
  const delivery=Math.max(0,Number(order.delivery||0));
  const discount=Math.max(0,Number(order.discount||0));
  const total=Math.max(0,Number(order.total??subtotal+delivery-discount));
  text("Subtotal",10,430,y); text(money(subtotal),10,540,y); y-=18;
  text("Delivery",10,430,y); text(money(delivery),10,540,y); y-=18;
  text("Discount",10,430,y); text(money(discount),10,540,y); y-=24;
  text("TOTAL",13,430,y,true); text(money(total),13,540,y,true); y-=42;
  text("Thank you for shopping with Cosmetic House LK.",9,36,y);
  const stream=lines.join("\n");
  const streamBytes=Buffer.from(stream,"ascii");
  const objects=[
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>","ascii"),
    Buffer.from("<< /Type /Pages /Kids [3 0 R] /Count 1 >>","ascii"),
    Buffer.from("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>","ascii"),
    Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>","ascii"),
    Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>","ascii"),
    Buffer.concat([Buffer.from(`<< /Length ${streamBytes.length} >>\nstream\n`,"ascii"),streamBytes,Buffer.from("\nendstream","ascii")])
  ];
  const chunks=[Buffer.from("%PDF-1.4\n","ascii")];
  const offsets=[0];
  let length=chunks[0].length;
  for(let i=0;i<objects.length;i++){
    offsets.push(length);
    const object=Buffer.concat([Buffer.from(`${i+1} 0 obj\n`,"ascii"),objects[i],Buffer.from("\nendobj\n","ascii")]);
    chunks.push(object); length+=object.length;
  }
  const xrefOffset=length;
  let xref=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`;
  for(const offset of offsets.slice(1)) xref+=`${String(offset).padStart(10,"0")} 00000 n \n`;
  xref+=`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  chunks.push(Buffer.from(xref,"ascii"));
  return Buffer.concat(chunks);
}

export class InvoiceFileStore {
  constructor({directory="data/invoices"}={}) { this.directory=resolve(directory); }
  filename(invoiceId) {
    if(!/^[A-Za-z0-9_-]{8,80}$/.test(String(invoiceId||""))) throw new Error("Invalid invoice ID.");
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
    const match=String(fileName||"").match(/^([A-Za-z0-9_-]{8,80})\.pdf$/);
    if(!match) throw new Error("Invalid stored invoice filename.");
    return this.read(match[1]);
  }
  async read(invoiceId) {
    return readFile(resolve(this.directory,this.filename(invoiceId)));
  }
}
