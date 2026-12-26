<script lang="ts">
  let {text}:{text:string}=$props();
  type Part={text:string;href?:string};
  function linkParts(value:string):Part[]{
    const parts:Part[]=[];let cursor=0;
    // Only explicit HTTP(S) and www addresses. No HTML interpretation or automatic requests.
    for(const match of value.matchAll(/(?:https?:\/\/|www\.)[^\s<>"'\x00-\x1f\x7f]+/gi)){
      const index=match.index??0;
      if(index>0&&!/[\s([{“‘]/.test(value[index-1]))continue;
      let label=match[0];
      while(/[.,!?;:…]$/.test(label))label=label.slice(0,-1);
      while(label.endsWith(')')&&(label.match(/\)/g)||[]).length>(label.match(/\(/g)||[]).length)label=label.slice(0,-1);
      while(label.endsWith(']')&&(label.match(/\]/g)||[]).length>(label.match(/\[/g)||[]).length)label=label.slice(0,-1);
      if(!label)continue;
      try{
        const url=new URL(/^www\./i.test(label)?'https://'+label:label);
        if(!['https:','http:'].includes(url.protocol)||!url.hostname||url.username||url.password)continue;
        if(index>cursor)parts.push({text:value.slice(cursor,index)});
        parts.push({text:label,href:url.href});cursor=index+label.length;
      }catch{/* Invalid URLs remain readable text. */}
    }
    if(cursor<value.length)parts.push({text:value.slice(cursor)});
    return parts;
  }
  let parts=$derived(linkParts(text));
</script>
<span class="message-link-text">{#each parts as part}{#if part.href}<a href={part.href} target="_blank" rel="noopener noreferrer">{part.text}</a>{:else}{part.text}{/if}{/each}</span>
<style>
  .message-link-text{white-space:pre-wrap;overflow-wrap:anywhere}
  a{color:#125a99;text-decoration:underline;text-underline-offset:2px;overflow-wrap:anywhere}
  a:focus-visible{outline:2px solid currentColor;outline-offset:2px;border-radius:2px}
</style>
