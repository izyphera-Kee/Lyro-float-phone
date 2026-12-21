// No network, no persisted images. Use only derived numbers inside the SVG.
export function neighborAvatar(name: string) {
    let seed = 2166136261;
    for (const c of name.normalize("NFKC").trim().toLowerCase()) {
        seed = Math.imul(seed ^ c.codePointAt(0)!, 16777619) >>> 0;
    }
    const h = seed % 360, accent = (h + 35 + (seed >> 10 & 127)) % 360;
    const x = 14 + (seed >> 12 & 31), y = 14 + (seed >> 18 & 15);
    const ink = "hsl(" + h + ",35%,22%)";
    const pet = seed % 2 ? '<path d="M12 34L13 9L29 22H35L51 9L52 34" />'
        : '<g><circle cx="17" cy="22" r="10"/><circle cx="47" cy="22" r="10"/></g>';
    const motif = [
        '<path d="M0 50Q14 28 31 43T64 35V64H0Z"/><path fill="white" opacity=".55" d="M0 55Q15 45 32 51T64 48V64H0Z"/>',
        '<path d="M0 49L23 18L42 46L52 33L64 46V64H0Z"/><path fill="ivory" d="M14 30L23 18L31 30L24 27L20 31Z"/>',
        '<path d="M29 64Q22 43 35 25" fill="none" stroke="'+ink+'" stroke-width="3"/><ellipse cx="22" cy="51" rx="10" ry="5"/><g transform="translate(35 25)">'+Array.from({length:6},(_,i)=>'<ellipse cy="-10" rx="7" ry="11" transform="rotate('+i*60+')"/>').join("")+'<circle r="7" fill="#ffdd8c"/></g>',
        pet+'<ellipse cx="32" cy="41" rx="24" ry="23"/><ellipse fill="#ffebd4" cx="32" cy="42" rx="21" ry="17"/><g fill="'+ink+'"><circle cx="23" cy="39" r="2.6"/><circle cx="41" cy="39" r="2.6"/><path d="M28 44h8l-4 4z"/></g>',
        '<path d="M0 29H12V49H17V21H32V38H39V14H55V32H64V64H0Z"/><path stroke="#ffdca1" stroke-width="4" stroke-dasharray="4 6" d="M5 34v26M24 25v31M46 19v42M52 29v33"/>',
    ][(seed >>> 5) % 5];
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="hsl('+h+',60%,73%)"/><stop offset="1" stop-color="hsl('+accent+',80%,91%)"/></linearGradient></defs><rect width="64" height="64" fill="url(#g)"/><circle cx="'+x+'" cy="'+y+'" r="10" fill="#fff5d7"/><g fill="hsl('+accent+',39%,42%)">'+motif+'</g></svg>';
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}
