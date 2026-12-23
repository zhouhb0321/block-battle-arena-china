import type { EventId } from './engine';

export function Brand() {
  return (
    <svg width="38" height="34" viewBox="0 0 38 34" aria-hidden="true">
      <path fill="#a590ff" d="M0 2h10v10H0zM14 2h10v10H14zM0 16h10v10H0z" />
      <path fill="#c3ff68" d="M14 16h10V6h10v20H24v6H14z"/>
    </svg>
  );
}

export function EventArt({ event }: { event: EventId }) {
  return (
    <svg viewBox="0 0 96 88" className="arena-art" aria-hidden="true">
      <path fill="currentColor" d="M12 17h3v-4h3v4h4v3h-4v4h-3v-4h-3zM78 60h4v-5h3v5h5v3h-5v5h-3v-5h-4zM70 8h4v4h-4zM14 69h5v5h-5z"/>
      {event === 'bolt' && <>
        <path fill="#008da5" d="M42 10h28v9h-5v8h-5v8h16v11h-8v8h-8v8h-8v8h-8v9H30v-8h4V56H18V44h6v-9h6v-9h6v-9h6z"/>
        <path fill="#3deedc" d="M42 6h28v8h-6v8h-6v8h-6v5h24v6h-8v8h-8v7h-8v8h-8v7h-8v5h-6v-8h4v-9h4V48H18v-6h6v-9h6v-9h6v-9h6z"/>
        <path fill="#c3fff3" d="M42 6h24v5H47v8h-6v9h-6v9h-6v7H18v-2h6v-9h6v-9h6v-9h6zM52 35h24v5H52z"/>
        <path stroke="#46fff5" opacity=".6" strokeWidth="3" d="M7 37h9M2 46h9M65 65h6"/>
      </>}
      {event === 'gem' && <>
        <path fill="#6430c8" d="M12 34l17-17h38l17 17v8L48 81 12 42z"/>
        <path fill="#bd78ff" d="M12 34l17-20h38l17 20-36 40z"/>
        <path fill="#edd3ff" d="M12 34l17-20h38l-5 6H33L22 34z"/>
        <path fill="#fff" d="M31 34l17-20 17 20z"/>
        <path fill="#984df5" d="M31 34h34L48 74zM67 14l-2 20h19z"/>
        <path fill="#dfbaff" d="M12 34h19l17 40z"/>
        <path fill="#7e30db" d="M65 34h19L48 74z"/>
        <path stroke="#fcddff" strokeWidth="3" d="M13 34h68M26 22h12M32 16v12"/>
      </>}
      {event === 'grid' && [[15, 40], [37, 40], [59, 40], [37, 16]].map(([x, y]) =>
        <g key={`${x}-${y}`} transform={`translate(${x} ${y})`}>
          <path fill="#ff8039" d="M0 8h21v22H0z"/>
          <path fill="#ffcf7e" d="M0 8l9-7h21l-9 7z"/>
          <path fill="#be462b" d="M21 8l9-7v22l-9 7z"/>
          <path fill="none" stroke="#ffa661" strokeWidth="3" d="M3 26V11h15"/>
        </g>)}
    </svg>
  );
}

// A stepped skyline, perspective track and a gold cup drawn on a 6-unit pixel grid.
export function TrophyScene() {
  return (
    <svg viewBox="0 0 660 340" className="arena-scene" aria-hidden="true">
      <defs>
        <radialGradient id="horizon">
          <stop stopColor="#ff8ab0"/><stop offset=".5" stopColor="#a457ff"/><stop offset="1" stopColor="#452bb0" stopOpacity="0"/>
        </radialGradient>
        <linearGradient id="track" x2="0" y2="1">
          <stop stopColor="#733acc"/><stop offset="1" stopColor="#1e1753"/>
        </linearGradient>
        <g id="spark" fill="currentColor">
          <path d="M-2-11h4v7h2v2h7v4H4v2H2v7h-4V4h-2V2h-7v-4h7v-2h2z"/>
        </g>
        <g id="handle">
          <path fill="#be5613" d="M0 0h-42v6h-6v42h6v12h12v12h24v6h24V60H-6v-6h-18V42h-6V18H0z"/>
          <path fill="#ffbd26" d="M0-6h-42v6h-6v42h6v12h12v12h24v6h24V60H-6v-6h-18v-6h-6V36h-6V6H0z"/>
          <path fill="#fff3a9" d="M0-6h-42v6h-6v24h6V0H0z"/>
        </g>
      </defs>
      <ellipse cx="385" cy="188" rx="350" ry="222" fill="url(#horizon)"/>
      <g fill="#eee0ff">
        {Array.from({ length: 55 }, (_, i) => <rect key={i} x={(i * 176 + 83) % 656} y={(i * i * 47 + 18) % 237} width={i % 4 ? 2 : 4} height={i % 4 ? 2 : 4} opacity={i % 3 ? .6 : 1}/>)}
      </g>
      <g stroke="#c197ff" opacity=".48">
        <path d="M97 192L278 11M41 139L131 49M503 163L650 16M540 207L685 62" strokeWidth="2"/>
        <path d="M134 184L199 119M559 150L618 91" strokeWidth="5"/>
      </g>
      {[0, 1].map(layer =>
        <g key={layer} fill={layer ? '#281657' : '#5d30a4'}>
          {Array.from({ length: 35 }, (_, i) => {
            const height = ((i * 31 + i * i * 3 + layer * 49) % (layer ? 57 : 93)) * (Math.abs(i - 19) / 19 + .45);
            return <rect key={i} x={i * 20} y={249 - height} width="21" height={height + 1}/>;
          })}
        </g>)}
      <path fill="url(#track)" d="M0 248h660v92H0z"/>
      <g stroke="#c288ff" strokeWidth="1.4" opacity=".55">
        {Array.from({ length: 17 }, (_, i) => <path key={i} d={`M${i * 43} 248l${(i - 9) * 65} 100`}/>)}
        <path d="M0 249h660M0 256h660M0 267h660M0 285h660M0 314h660"/>
      </g>
      <g transform="translate(380 0)">
        <path fill="#23154c" d="M-135 283h270v23h-270zM-112 259h224v24h-224zM-85 240H85v20H-85z"/>
        <path fill="#a883ff" d="M-135 283h270v5h-270zM-112 259h224v5h-224zM-85 240H85v5H-85z"/>
        <path fill="#6238c2" d="M-135 301h270v5h-270zM-112 278h224v5h-224zM-85 254H85v5H-85z"/>
        <g className="arena-cup">
          <use href="#handle" x="-54" y="81"/><use href="#handle" transform="translate(54 81) scale(-1 1)"/>
          <path fill="#b54518" d="M-66 57H66v60h-6v24h-6v12H42v12H24v6h-6v24h12v12h18v24h-96v-24h18v-12h12v-24h-6v-6h-18v-12h-12v-12h-6v-24h-6z"/>
          <path fill="#ffac16" d="M-66 57H60v60h-6v18h-6v12H36v12H18v6h-6v30h12v12h-48v-12h12v-30h-12v-6h-18v-12h-12v-12h-6v-18h-6z"/>
          <path fill="#ffdc45" d="M-60 63h102v54h-6v18h-6v12H18v6h-48v-6h-12v-12h-12v-18h-6zM-12 171H0v24h-12z"/>
          <path fill="#fff7b8" d="M-54 75h12v42h-12zM-48 117h12v12h-12zM-42 129h12v12h-12z"/>
          <path fill="#ffe66c" d="M-72 51H72v18H-72zM-36 195h72v12h-72zM-48 207h96v6h-96z"/>
          <path fill="#fffad6" d="M-72 51H72v6H-72zM-36 195h36v6h-36z"/>
          <path fill="#e67614" d="M-72 63H72v6H-72zM-6 81H6v12h6v6h18v6h-6v6h-6v6h-6v12h6v6H6v-6H-6v6h-12v-6h6v-12h-6v-6h-6v-6h-6v-6h18v-6h6z"/>
          <path fill="#361955" d="M-48 213h96v18h-96z"/><path fill="#ffc53e" d="M-24 213h48v12h-48zM-54 231H54v6H-54z"/>
        </g>
      </g>
      <g color="#fff5b5">
        <use href="#spark" x="248" y="76"/><use href="#spark" x="514" y="157"/>
        <use href="#spark" x="599" y="50"/><use href="#spark" x="298" y="166"/>
      </g>
      <path fill="#c3ff68" d="M171 142h10v10h-10zM508 51h8v14h-8zM548 198h12v8h-12z"/>
      <path fill="#ff92bb" d="M198 79h8v14h-8zM561 117h10v10h-10zM260 196h12v8h-12z"/>
    </svg>
  );
}
