import { buildReviewRows } from "./scripts/catalogue-review-core.mjs";
const el = id => document.getElementById(id);
let latest = null;
const money = value => value == null ? "—" : "LKR " + Number(value).toLocaleString("en-LK",{maximumFractionDigits:0});
function safe(value) {
 return String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
async function readJson(input) {
 if (!input.files?.[0]) throw new Error("Select both JSON files.");
 const value = JSON.parse(await input.files[0].text());
 if (!Array.isArray(value)) throw new Error(input.files[0].name + " must contain a JSON array.");
 return value;
}
function status(message,kind) { el("status").textContent=message; el("status").dataset.kind=kind || "info"; }
function rules() {
 const method=el("method").value, rate=Number(el("rate").value);
 return {method,markupPercent:method==="percentage_markup"?rate:0,
 fixedMarkup:method==="fixed_markup"?rate:0,targetMarginPercent:method==="target_margin"?rate:0,
 minimumMarginPercent:Number(el("minimumMargin").value),roundTo:Number(el("roundTo").value)};
}
function render(rows) {
 const matched=rows.filter(x=>x.status==="matched");
 const stats=[["Source products",rows.length],["Verified matches",matched.length],
 ["Needs manual matching",rows.length-matched.length],["Draft proposals",matched.filter(x=>x.proposal).length]];
 el("summary").innerHTML=stats.map(x=>"<article><span>"+x[0]+"</span><strong>"+x[1]+"</strong></article>").join("");
 el("rows").innerHTML=rows.map(row=>"<tr><td>"+safe(row.sourceTitle || "Unnamed")+"<small>"+safe(row.localName || "")+"</small></td>"+
 "<td>"+(row.status==="matched"?"Verified":"Unmatched")+"</td><td>"+money(row.sourceCost)+"</td>"+
 "<td>"+money(row.currentRetailPrice)+"</td><td>"+(row.proposal?money(row.proposal.proposedPrice):safe(row.proposalError||"—"))+"</td>"+
 "<td>"+safe(row.sourceAvailability||"unknown")+"</td></tr>").join("");
}
el("method").addEventListener("change",()=>{
 const method=el("method").value;
 el("rateLabel").firstChild.textContent=method==="fixed_markup"?"Fixed markup (LKR)":method==="target_margin"?"Target gross margin (%)":"Markup percentage";
});
el("runReview").addEventListener("click",async()=>{
 try {
  const values=await Promise.all([readJson(el("sourceFile")),readJson(el("catalogueFile"))]);
  const reportRows=buildReviewRows(values[0],values[1],rules());
  latest={generatedAt:new Date().toISOString(),rules:rules(),sourceCount:values[0].length,localCount:values[1].length,rows:reportRows,
   safety:{approved:false,liveCatalogueChanged:false,retailPricesChanged:false,stockChanged:false,shopifyChanged:false}};
  render(reportRows);el("exportReview").disabled=false;
  status("Review generated. All prices are drafts and require your approval.","success");
 } catch(error) { status(error.message,"error"); }
});
el("exportReview").addEventListener("click",()=>{
 if(!latest)return;
 const blob=new Blob([JSON.stringify(latest,null,2)],{type:"application/json"});
 const url=URL.createObjectURL(blob),a=document.createElement("a");
 a.href=url;a.download="cosmetic-house-pricing-review.json";a.click();URL.revokeObjectURL(url);
});
