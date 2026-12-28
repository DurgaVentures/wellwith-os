<script lang="ts">
  type Article = { id:string; category:string; title:string; summary:string; readTime:string; body:string[]; note?:string };
  const articles:Article[] = [
    {id:'sea-buckthorn',category:'Ingredients',title:'Getting to know sea buckthorn',summary:'A simple introduction to the bright orange Himalayan berry and how to learn about products made with it.',readTime:'3 min read',body:[
      'Sea buckthorn is a shrub that produces small orange berries. The fruit and other parts of the plant are used in a range of food, cosmetic and wellness products.',
      'Different products can use different parts of the plant and different preparations, such as juice, pulp, dried berries, oils or extracts. These are not interchangeable, so check the product name and ingredient list.',
      'When comparing products, look at the full ingredient list, serving information, pack size, storage directions and any cautions printed on the label.'
    ],note:'This is general ingredient education, not a claim that sea buckthorn treats or prevents a medical condition.'},
    {id:'read-labels',category:'Everyday guidance',title:'How to read a product label',summary:'Check ingredients, serving directions, storage instructions and cautions before use.',readTime:'2 min read',body:[
      'Start with the product name and ingredient list. Check whether the product contains any ingredient you avoid or are sensitive to.',
      'Read the serving size and directions on the pack. Do not assume that directions for one format apply to another product.',
      'Check the storage instructions, best-before date, batch details and manufacturer information. Follow the label supplied with your exact pack.'
    ]},
    {id:'juice-pulp',category:'Product formats',title:'Juice, pulp and dried berries: what is different?',summary:'Understand why product formats and serving directions should not be compared one-to-one.',readTime:'2 min read',body:[
      'Juice and pulp are wet fruit preparations, while dried berries have had much of their water removed. Their texture, concentration, portion size and intended use can therefore differ.',
      'A spoonful, glass or handful are not equivalent serving measures. Use the serving guidance printed on the specific product rather than converting between formats yourself.',
      'If you have a question about a particular WELLWITH pack, contact customer support and share the product name and pack size.'
    ]},
    {id:'safe-use',category:'Everyday guidance',title:'A thoughtful approach to wellness products',summary:'Use products responsibly and keep personal health needs in view.',readTime:'3 min read',body:[
      'Wellness products are not substitutes for a varied diet, prescribed treatment or advice from a qualified healthcare professional.',
      'If you are pregnant or breastfeeding, have a medical condition, have allergies, or take regular medicines, ask your doctor or pharmacist before starting a new supplement or concentrated product.',
      'Stop using a product and seek appropriate medical advice if you experience an unexpected reaction. Keep products out of reach of children and follow pack-specific directions.'
    ]},
    {id:'storage',category:'Everyday guidance',title:'Storage and freshness checklist',summary:'A few checks to help you care for the product you purchased.',readTime:'2 min read',body:[
      'Follow the storage instructions printed on your product. Different formats may have different requirements before and after opening.',
      'Keep the cap or closure secure, use clean utensils where relevant, and avoid using a product beyond its best-before date.',
      'If the pack is damaged, the seal is broken on arrival, or the product looks or smells unusual, do not use it. Contact WELLWITH support with your order details and a photo of the pack.'
    ]},
    {id:'orders',category:'Shopping help',title:'Need help with an order?',summary:'Find order updates, delivery information and customer support in your account.',readTime:'1 min read',body:[
      'Open Orders in your WELLWITH customer account to review online orders and available purchase history. Online order status is updated as the team processes the order.',
      'For an order or delivery question, open Support and raise a ticket under Order & delivery. Include your order number so the team can locate the purchase.',
      'For product questions, choose Product enquiry and mention the exact product name and pack size.'
    ]}
  ];
  const categories = ['All',...Array.from(new Set(articles.map(article=>article.category)))];
  let selectedCategory = 'All';
  let query = '';
  let expandedId = '';
  $: filtered = articles.filter(article => (selectedCategory==='All' || article.category===selectedCategory) && (article.title+' '+article.summary+' '+article.category).toLowerCase().includes(query.trim().toLowerCase()));
  function toggle(id:string) { expandedId = expandedId===id ? '' : id; }
</script>

<section class="knowledge-page">
  <header class="knowledge-hero">
    <span class="eyebrow">THE WELLWITH JOURNAL</span>
    <h1>Learn a little. <em>Live well.</em></h1>
    <p>Clear, practical reading about ingredients, product formats and getting help with your WELLWITH purchases.</p>
    <div class="hero-mark" aria-hidden="true">W</div>
  </header>

  <div class="knowledge-tools">
    <label class="search-label"><span>Search the knowledge centre</span><input bind:value={query} placeholder="Try “sea buckthorn” or “storage”…"/></label>
    <div class="category-tabs" aria-label="Article categories">
      {#each categories as category}
        <button class:active={selectedCategory===category} aria-pressed={selectedCategory===category} onclick={()=>selectedCategory=category}>{category}</button>
      {/each}
    </div>
  </div>

  <div class="knowledge-heading"><div><span class="eyebrow">EXPLORE & UNDERSTAND</span><h2>Knowledge library</h2></div><small>{filtered.length} {filtered.length===1?'article':'articles'}</small></div>

  {#if filtered.length}
    <div class="article-grid">
      {#each filtered as article}
        <article class:expanded={expandedId===article.id} class="article-card">
          <div class="article-topline"><span>{article.category}</span><small>{article.readTime}</small></div>
          <h3>{article.title}</h3>
          <p class="article-summary">{article.summary}</p>
          {#if expandedId===article.id}
            <div class="article-body">
              {#each article.body as paragraph}<p>{paragraph}</p>{/each}
              {#if article.note}<aside>{article.note}</aside>{/if}
            </div>
          {/if}
          <button class="read-button" aria-expanded={expandedId===article.id} onclick={()=>toggle(article.id)}>{expandedId===article.id?'Close article':'Read article'} <span>{expandedId===article.id?'−':'↗'}</span></button>
        </article>
      {/each}
    </div>
  {:else}
    <div class="knowledge-empty"><strong>No articles found</strong><p>Try a different search term or category.</p><button onclick={()=>{query='';selectedCategory='All';}}>Clear filters</button></div>
  {/if}

  <aside class="knowledge-disclaimer">
    <strong>Important</strong>
    <p>Content here is for general information only. It is not medical advice, a diagnosis or a treatment recommendation. Product-specific directions and cautions on the pack take priority. Speak with a qualified healthcare professional about personal health questions.</p>
  </aside>
  <section class="knowledge-help"><div><span class="eyebrow">WE'RE HERE TO HELP</span><h2>Still have a question?</h2><p>Our customer care team can help with product and order enquiries.</p></div><button onclick={()=>window.dispatchEvent(new CustomEvent('wellwith-open-support'))}>Contact support <span>→</span></button></section>
</section>

<style>
  .knowledge-page{padding:24px 0 42px;color:#263426}
  .knowledge-hero{position:relative;overflow:hidden;padding:clamp(28px,5vw,54px);margin:0 0 24px;border-radius:18px;background:#344326;color:#fff}
  .eyebrow{display:block;color:#aa955d;font-size:9px;font-weight:900;letter-spacing:2px}
  .knowledge-hero h1{position:relative;z-index:1;margin:15px 0 12px;font-family:Georgia,serif;font-size:clamp(42px,7vw,66px);font-weight:500;line-height:.98;letter-spacing:-2px}
  .knowledge-hero h1 em{color:#d6c58e;font-weight:400}
  .knowledge-hero>p{position:relative;z-index:1;max-width:470px;margin:0;color:#e2e7d9;font-size:13px;line-height:1.7}
  .hero-mark{position:absolute;right:4%;bottom:-90px;color:#ffffff0d;font-size:300px;font-weight:900;line-height:1}
  .knowledge-tools{display:grid;gap:14px;margin:0 0 28px}
  .search-label{display:grid;gap:7px;color:#6c7766;font-size:11px;font-weight:750}
  .search-label input{width:100%;min-height:46px;padding:0 14px;border:1px solid #dfe5d9;border-radius:9px;background:#fff;color:#29382b;font:inherit;font-size:13px;outline:none}
  .search-label input:focus{border-color:#74865d;box-shadow:0 0 0 3px #74865d18}
  .category-tabs{display:flex;gap:7px;overflow-x:auto;padding-bottom:4px;scrollbar-width:none}
  .category-tabs button{flex:0 0 auto;padding:9px 13px;border:1px solid #e0e5da;border-radius:30px;background:#fff;color:#697464;font-size:10px;font-weight:750}
  .category-tabs button.active{border-color:#344326;background:#344326;color:#fff}
  .knowledge-heading{display:flex;justify-content:space-between;align-items:end;gap:12px;margin:0 0 15px}
  .knowledge-heading h2,.knowledge-help h2{margin:7px 0 0;color:#29382b;font-family:Georgia,serif;font-size:clamp(25px,4vw,32px);font-weight:500;letter-spacing:-.7px}
  .knowledge-heading>small{color:#899183;font-size:10px}
  .article-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:13px}
  .article-card{display:flex;flex-direction:column;align-items:flex-start;min-width:0;padding:20px;border:1px solid #e1e6dc;border-radius:12px;background:#fff;box-shadow:0 5px 20px #26342608}
  .article-topline{display:flex;justify-content:space-between;gap:12px;width:100%;color:#9b8750;font-size:9px;font-weight:900;letter-spacing:1px;text-transform:uppercase}
  .article-topline small{color:#92998c;font-size:9px;font-weight:600;letter-spacing:0;text-transform:none;white-space:nowrap}
  .article-card h3{margin:17px 0 8px;color:#29382b;font-family:Georgia,serif;font-size:22px;font-weight:500;line-height:1.18}
  .article-summary{margin:0 0 18px;color:#75806f;font-size:12px;line-height:1.65}
  .read-button{display:flex;justify-content:space-between;align-items:center;gap:20px;width:100%;margin-top:auto;padding:12px 0 0;border:0;border-top:1px solid #edf0e9;background:transparent;color:#40553a;font-size:11px;font-weight:850;text-align:left}
  .read-button span{font-size:17px}
  .article-body{width:100%;padding:3px 0 15px}
  .article-body p{color:#566250;font-size:12px;line-height:1.75}
  .article-body aside{padding:12px;border-left:3px solid #b69b59;background:#f6f5ee;color:#727b68;font-size:11px;line-height:1.6}
  .knowledge-empty{padding:34px 18px;border:1px solid #e3e8dd;border-radius:12px;background:#fff;text-align:center}
  .knowledge-empty strong{color:#344326}.knowledge-empty p{color:#7d8776;font-size:12px}.knowledge-empty button{padding:9px 13px;border-radius:7px;background:#edf1e8;color:#344326;font-size:11px;font-weight:800}
  .knowledge-disclaimer{margin:18px 0;padding:16px 18px;border:1px solid #e7e8df;border-radius:10px;background:#f7f7f2}
  .knowledge-disclaimer strong{color:#45563b;font-size:11px}.knowledge-disclaimer p{margin:6px 0 0;color:#778071;font-size:11px;line-height:1.65}
  .knowledge-help{display:flex;align-items:center;justify-content:space-between;gap:18px;padding:20px 22px;border-radius:12px;background:#f0f2e9}
  .knowledge-help p{margin:7px 0 0;color:#76806f;font-size:11px;line-height:1.5}
  .knowledge-help button{flex:0 0 auto;padding:13px 15px;border-radius:7px;background:#344326;color:#fff;font-size:11px;font-weight:850}
  .knowledge-help button span{margin-left:14px}
  @media(max-width:700px){.knowledge-page{padding:16px 0 100px}.knowledge-hero{padding:28px 23px;border-radius:14px}.knowledge-hero h1{font-size:47px}.hero-mark{right:-9%;bottom:-48px;font-size:210px}.article-grid{grid-template-columns:1fr}.article-card{padding:17px}.knowledge-help{align-items:flex-start;flex-direction:column}.knowledge-help button{width:100%}}

 .knowledge-page{padding:20px 0 30px;color:#17342b}
 .knowledge-hero{padding:clamp(22px,4vw,42px);border-radius:20px;background:linear-gradient(120deg,#124d3c,#277c5d)}
 .knowledge-hero .eyebrow{color:#d7f0dc}
 .knowledge-hero h1{font:780 clamp(34px,5vw,56px)/1.08 Inter,ui-sans-serif,system-ui,sans-serif;letter-spacing:-1.5px;margin:9px 0 12px}
 .knowledge-hero h1 em{color:#d7f0dc;font-weight:750}
 .knowledge-hero>p{font-size:14px;color:#edf8ef}
 .eyebrow,.article-topline{color:#536f5b;letter-spacing:1.2px}
 .search-label input{font-size:16px;border-radius:12px;border-color:#dce7df;min-height:46px}
 .category-tabs button{font-size:13px;min-height:40px;border-color:#dce7df;color:#53645c}
 .category-tabs button.active{background:#17634b;border-color:#17634b;color:#fff}
 .article-grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
 .article-card{border:1px solid #dce7df;border-radius:16px;padding:20px;box-shadow:0 8px 25px #183c2710}
 .article-card h3,.knowledge-heading h2,.knowledge-help h2{font:750 21px/1.25 Inter,ui-sans-serif,system-ui,sans-serif;color:#17342b;letter-spacing:-.45px;overflow-wrap:anywhere}
 .article-summary,.article-body p{font-size:14px;color:#53645c}.article-topline small,.knowledge-heading>small{font-size:11px;color:#53645c}
 .read-button{font-size:14px;min-height:44px;color:#17634b}
 .article-body aside,.knowledge-disclaimer{background:#f5f8f4;border-color:#dce7df;color:#53645c;font-size:12px}
 .knowledge-help{background:#e5f2ea;border-radius:16px}.knowledge-help p{font-size:13px;color:#53645c}.knowledge-help button{background:#17634b;min-height:44px;border-radius:12px;font-size:14px}
 @media(max-width:1100px){.article-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
 @media(max-width:700px){.knowledge-page{padding:14px 0 20px}.article-grid{grid-template-columns:1fr}.knowledge-hero{padding:22px 18px}.knowledge-hero h1{font-size:34px}.article-card{padding:16px}}

 .knowledge-page{padding:7px 0 20px}
 .knowledge-hero{padding:13px 16px;border-radius:12px;margin:0 0 9px}
 .knowledge-hero h1{font-size:clamp(24px,3vw,35px);line-height:1.15;margin:5px 0 6px;letter-spacing:-.6px}
 .knowledge-hero>p{font-size:13px;line-height:1.35}
 .hero-mark{font-size:130px;bottom:-40px}
 .knowledge-tools{gap:6px;margin:0 0 9px}
 .search-label{gap:3px;margin:0}
 .search-label input{min-height:44px;margin:0}
 .category-tabs{flex-wrap:wrap;gap:5px;overflow:visible;padding:0}
 .category-tabs button{min-height:44px;min-width:44px;padding:6px 9px;white-space:normal;overflow-wrap:anywhere;font-size:12px}
 .knowledge-heading{margin:0 0 6px;align-items:baseline;gap:8px}
 .knowledge-heading h2,.knowledge-help h2{font-size:18px;margin:3px 0 0}
 .article-grid{gap:8px;align-items:start}
 .article-card{padding:11px;border-radius:12px;box-shadow:none}
 .article-topline{gap:6px;font-size:10px;letter-spacing:.6px}
 .article-card h3{font-size:17px;line-height:1.25;margin:7px 0 4px}
 .article-summary{font-size:13px;line-height:1.4;margin:0 0 6px}
 .read-button{margin-top:auto;padding:5px 0;min-height:44px}
 .article-body{padding:3px 0 8px}
 .article-body p{font-size:14px;line-height:1.55}
 .article-body aside{padding:8px 10px}
 .knowledge-disclaimer{margin:9px 0;padding:10px;border-radius:9px}
 .knowledge-disclaimer p{font-size:12px}
 .knowledge-help{padding:12px;gap:8px}
 .knowledge-empty{padding:16px 10px}
 .knowledge-empty button{min-height:44px}
</style>
