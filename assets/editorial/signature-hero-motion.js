(() => {
 const reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
 const items=document.querySelectorAll("[data-reveal]");
 if("IntersectionObserver" in window&&!reduced){
  const observer=new IntersectionObserver((entries,obs)=>entries.forEach(e=>{if(e.isIntersecting){e.target.classList.add("is-revealed");obs.unobserve(e.target)}}),{threshold:.12,rootMargin:"0px 0px -35px 0px"});
  items.forEach(item=>observer.observe(item));
 } else items.forEach(item=>item.classList.add("is-revealed"));
 const hero=document.querySelector("[data-signature-parallax]");
 if(!hero||reduced)return;
 let ticking=false;
 const update=()=>{const rect=hero.getBoundingClientRect();const y=Math.max(-12,Math.min(22,(rect.top/Math.max(window.innerHeight,1))*-18));hero.style.setProperty("--hero-parallax",y.toFixed(1)+"px");ticking=false};
 const onScroll=()=>{if(!ticking){requestAnimationFrame(update);ticking=true}};
 window.addEventListener("scroll",onScroll,{passive:true});window.addEventListener("resize",onScroll,{passive:true});update();
})();