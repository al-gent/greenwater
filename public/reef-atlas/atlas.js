import { photos } from './photos.js'

// North to south. Positions are percentages of coast.webp, not sampling coordinates.
const points = {
  'South Cape Mendocino': [19.73, 8.72],
  'Ten Mile': [25.56, 18.23],
  'Stewarts Point': [29.38, 28.68],
  'Bodega Head': [32.84, 32.54],
  'Ano Nuevo': [40.17, 45.83],
  'Point Lobos': [44.14, 52.39],
  'Piedras Blancas': [50.77, 61.63],
  'Point Buchon': [54.55, 66.29],
  'Carrington Point': [62.63, 79.23],
  'Anacapa Island': [69.96, 79.39],
  Swamis: [90.86, 89.88],
  'South La Jolla': [91.06, 92.22],
}
const places = Object.keys(points)
const label = (name) => ({ 'Ano Nuevo': 'Año Nuevo', Swamis: 'Swami’s' })[name] || name
const $ = (id) => document.getElementById(id)
const area = $('area'),
  species = $('species'),
  when = $('when'),
  plot = $('plot'),
  se = $('se')
const buttons = [...document.querySelectorAll('.metrics button')]
const codes = ['CPUE', 'BPUE', 'Length_cm']
const units = ['Fish per angler-hour', 'Kilograms per angler-hour', 'Mean length in cm']
const pins = []
let surveys,
  metric = 0,
  selected = 2025,
  years = [],
  X = [],
  rows = []

function options(el, names, preferred) {
  el.replaceChildren(...names.map((n) => new Option(label(n), n)))
  el.value = names.includes(preferred) ? preferred : names[0]
}

function setup(preferred = species.value) {
  const local = Object.keys(surveys[area.value]).filter((n) => n !== 'All species')
  options(species, metric === 2 ? local : ['All species', ...local], preferred)
  update()
}

function go(name) {
  area.value = name
  setup()
}

function buildMap() {
  const offsets = [0, 0, -4, 4, 0, 0, 0, 0, -6, 15, -13, 13]
  for (const [i, name] of places.entries()) {
    const [x, y] = points[name],
      el = document.createElement('button')
    el.className = 'pin' + (i >= 6 ? ' west' : '')
    el.innerHTML = '<i></i><span>' + label(name) + '</span>'
    el.style.left = x + '%'
    el.style.top = y + '%'
    if (offsets[i]) {
      el.querySelector('span').style.transform = 'translateY(' + offsets[i] + 'px)'
      el.style.height = '12px'
    }
    el.onclick = () => go(name)
    $('map').append(el)
    pins.push(el)
  }
  $('state').onclick = () => go('All areas')
  $('prev').onclick = () => go(places.at(Math.max(0, places.indexOf(area.value)) - 1))
  $('next').onclick = () => go(places[(places.indexOf(area.value) + 1) % places.length])
}

function refresh() {
  const i = places.indexOf(area.value),
    f = photos[species.value]
  $('name').textContent = label(area.value)
  $('region').textContent =
    i < 0
      ? 'Statewide survey'
      : ['North Coast', 'Central Coast', 'South Coast'][Math.floor(i / 4)] +
        '  ·  ' +
        String(i + 1).padStart(2, '0') +
        ' / ' +
        places.length
  pins.forEach((b, j) => b.setAttribute('aria-pressed', i === j))
  $('state').setAttribute('aria-pressed', i < 0)
  $('fish').src = f.img
  $('fish').alt = f.taxon
  $('common').textContent = f.name
  $('tax').textContent = f.name === 'All species' ? 'All recorded catches' : f.taxon
  $('credit').href = f.url
  $('credit').title = f.author + ' · ' + f.license
  $('byline').innerHTML = 'Photo &nbsp;' + credit(f)
  $('warning').textContent = f.note
}

function credit(f) {
  return (
    '<a href="' +
    f.url +
    '" target="_blank" rel="noopener">' +
    f.author +
    '</a> · <a target="_blank" rel="noopener" href="' +
    f.link +
    '">' +
    f.license +
    '</a>'
  )
}

function guide(on) {
  if (on && !$('gallery').childElementCount) {
    for (const f of Object.values(photos)) {
      if (f.name === 'All species') continue
      const card = document.createElement('article')
      card.innerHTML =
        '<button><img loading="lazy" src="' +
        f.img +
        '" alt=""><b>' +
        f.name +
        '</b><em>' +
        f.taxon +
        '</em></button><small>' +
        credit(f) +
        '</small>' +
        (f.note ? '<small>' + f.note + '</small>' : '')
      card.querySelector('button').onclick = () => {
        if (!surveys[area.value][f.name]) area.value = 'All areas'
        guide(false)
        setup(f.name)
        $('view').focus()
        window.scrollTo(0, 0)
      }
      $('gallery').append(card)
    }
  }
  $('guide').hidden = !on
  $('explore').hidden = on
  $('byline').hidden = on
  $('toggle').textContent = on ? 'Back to atlas' : 'Fish guide'
  if (!on) requestAnimationFrame(draw)
}

// Each year holds [protected, reference]. Site rows store catch mean/SE,
// biomass mean/SE, count, length mean/SE, measured count and missing biomass flag.
function observations() {
  const source = surveys[area.value],
    base = source['All species'],
    series = source[species.value]
  const column = [0, 2, 5][metric]
  const keys = Object.keys(base).map(Number)
  years = Array.from(
    { length: Math.max(...keys) - Math.min(...keys) + 1 },
    (_, i) => Math.min(...keys) + i,
  )
  return years.map((y) =>
    [0, 1].map((i) => {
      const t = series[y]?.[i],
        site = base[y]?.[i]
      // The sparse file omits zero catches. Never turn a survey gap or missing length into zero.
      if (!t && site && metric !== 2) return [0, site[column + 1] == null ? null : 0]
      return [t?.[column], t?.[column + 1], t?.[8], t?.[7]]
    }),
  )
}

function update() {
  rows = observations()
  refresh()
  $('unit').textContent = units[metric]
  buttons.forEach((b, i) => b.setAttribute('aria-pressed', i === metric))
  when.min = years[0]
  when.max = years.at(-1)
  $('start').textContent = when.min
  $('end').textContent = when.max
  const available = years.filter((y, i) => rows[i].every((t) => t[0] != null))
  if (!available.includes(selected)) selected = available.at(-1) ?? years.at(-1)
  const csv = [
    'Area,Species,Year,Site,Mean_' + codes[metric] + ',SE,Missing_biomass_in_source',
    ...rows.flatMap((pair, i) =>
      pair.map((t, j) =>
        [area.value, species.value, years[i], j ? 'REF' : 'MPA', t[0], t[1], t[2] ? 'yes' : ''].join(
          ',',
        ),
      ),
    ),
  ]
  $('csv').href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(csv.join('\n'))
  draw()
}
function draw() {
  if (!plot.clientWidth) return
  const w = plot.clientWidth,
    h = plot.clientHeight,
    L = 34,
    R = w - 18,
    top = 15,
    bot = h - 29
  X = years.map((_, i) => (years.length === 1 ? (L + R) / 2 : L + (i * (R - L)) / (years.length - 1)))
  const data = rows.flat().filter((t) => t[0] != null),
    lo = Math.min(...data.map((t) => t[0] - (se.checked ? t[1] || 0 : 0))),
    hi = Math.max(...data.map((t) => t[0] + (se.checked ? t[1] || 0 : 0)), 0.001)
  let low = metric === 2 && data.length ? Math.max(0, lo - 1) : 0
  const raw = (hi - low) / 4.5,
    pow = 10 ** Math.floor(Math.log10(raw)),
    step = [1, 2, 2.5, 4, 5, 10].find((s) => s * pow >= raw) * pow
  low = Math.floor(low / step) * step
  const high = Math.ceil(hi / step) * step,
    Y = (v) => bot - ((v - low) / (high - low)) * (bot - top)
  let svg = ''
  const line = (x, y, u, v, c, o = 1) =>
    '<path d="M' + x + ' ' + y + 'L' + u + ' ' + v + '" stroke="' + c + '" opacity="' + o + '"/>'
  for (let v = low; v <= high + step * 0.001; v += step)
    svg +=
      line(L, Y(v), R, Y(v), 'var(--edge)') +
      '<text x="' +
      (L - 7) +
      '" y="' +
      (Y(v) + 4) +
      '" text-anchor="end">' +
      +v.toFixed(5) +
      '</text>'
  const stride = Math.max(1, Math.ceil((48 * (years.length - 1)) / (R - L)))
  years.forEach((y, i) => {
    if (i === years.length - 1 || (i % stride === 0 && years.length - 1 - i >= stride))
      svg += '<text text-anchor="middle" x="' + X[i] + '" y="' + (bot + 20) + '">' + y + '</text>'
  })
  svg += '<g id="focus"></g>'
  for (const j of [0, 1]) {
    const color = j ? 'var(--reef)' : 'var(--sea)'
    let d = '',
      marks = '',
      prev = false
    rows.forEach((pair, i) => {
      let [v, e] = pair[j]
      if (v == null) {
        prev = false
        return
      }
      let x = X[i],
        y = Y(v)
      d += (prev ? 'L' : 'M') + x + ' ' + y
      prev = true
      if (se.checked && e != null) {
        const a = Y(v + e),
          b = Y(Math.max(low, v - e))
        marks +=
          line(x, a, x, b, color, 0.6) +
          line(x - 3, a, x + 3, a, color, 0.6) +
          line(x - 3, b, x + 3, b, color, 0.6)
      }
      marks += j
        ? '<rect x="' +
          (x - 2.4) +
          '" y="' +
          (y - 2.4) +
          '" width="4.8" height="4.8" rx=".6" fill="' +
          color +
          '"/>'
        : '<circle cx="' + x + '" cy="' + y + '" r="2.6" fill="' + color + '"/>'
    })
    svg +=
      '<path stroke="' +
      color +
      '" stroke-linejoin="round" fill="none" stroke-width="2.2" d="' +
      d +
      '"/>' +
      marks
  }
  plot.innerHTML = svg
  focusYear(selected)
}
function focusYear(y) {
  if (!years.includes(y)) return
  selected = y
  when.value = y
  $('year').textContent = y
  const i = years.indexOf(y),
    x = X[i],
    pair = rows[i],
    notes = []
  $('focus').innerHTML =
    '<rect x="' +
    (x - 7) +
    '" y="5" width="14" height="' +
    (plot.clientHeight - 29) +
    '" rx="6" fill="currentColor" opacity=".07"/>'
  pair.forEach(([v, e, missing, n], j) => {
    const id = j ? 'r' : 'm'
    $(id).textContent = v == null ? '—' : v > 0 && v < 0.005 ? '<0.01' : v.toFixed(2)
    $(id + 's').textContent =
      metric === 2 && n
        ? n.toLocaleString() + ' fish'
        : se.checked && e != null
          ? '± ' + e.toFixed(2)
          : ''
  })
  if (!surveys[area.value]['All species'][y]) notes.push('No survey data for this area in ' + y + '.')
  else if (pair.every((t) => t[0] == null))
    notes.push('No estimates available for this selection in ' + y + '.')
  if (area.value === 'All areas')
    notes.push('Survey coverage expanded in 2017. Combined results depend on which sites were sampled.')
  if (area.value === 'Anacapa Island' && y === 2024 && species.value === 'All species')
    notes.push('The public data and live dashboard differ for this reference site in 2024.')
  if (metric === 1 && pair.some((t) => t[2]))
    notes.push('Some biomass values are missing. Totals include only available estimates.')
  $('note').textContent = notes.join(' ')
}
function inspect(e) {
  const x = e.clientX - plot.getBoundingClientRect().left
  focusYear(years[X.reduce((b, v, i) => (Math.abs(v - x) < Math.abs(X[b] - x) ? i : b), 0)])
}

let copied
async function share() {
  const url = new URL(location.pathname, location.origin)
  url.hash = new URLSearchParams({
    area: area.value,
    species: species.value,
    metric: codes[metric],
    year: selected,
    se: Number(se.checked),
    guide: Number(!$('guide').hidden),
  })
  try {
    await navigator.clipboard.writeText(url.href)
    $('share').textContent = 'Link copied'
    clearTimeout(copied)
    copied = setTimeout(() => {
      $('share').textContent = 'Copy link to this view'
    }, 2200)
  } catch {
    // Cross-origin embeds may not have clipboard access.
    window.prompt('Copy this link', url.href)
  }
}

function openLink() {
  const params = new URLSearchParams(location.hash.slice(1))
  metric = Math.max(0, codes.indexOf(params.get('metric')))
  se.checked = params.get('se') === '1'
  options(
    area,
    ['All areas', ...places],
    places.includes(params.get('area')) || params.get('area') === 'All areas'
      ? params.get('area')
      : 'Point Lobos',
  )
  $('explore').hidden = false
  setup(params.get('species') || 'Vermilion Rockfish')
  focusYear(Number(params.get('year')))
  guide(params.get('guide') === '1')
}

async function start() {
  const response = await fetch('/reef-atlas/surveys.json')
  if (!response.ok) throw new Error('Survey download failed')
  surveys = await response.json()
  buildMap()
  openLink()
  window.addEventListener('hashchange', openLink)
  $('status').hidden = true
  $('view').disabled = false
  $('view').onclick = () => guide($('guide').hidden)
  $('share').onclick = share
  buttons.forEach(
    (b, i) =>
      (b.onclick = () => {
        if (i !== metric) {
          metric = i
          setup()
        }
      }),
  )
  area.onchange = () => setup()
  species.onchange = () => update()
  se.onchange = draw
  when.oninput = () => focusYear(Number(when.value))
  plot.onpointerdown = inspect
  plot.onpointermove = (e) => {
    if (e.pointerType === 'mouse' || e.buttons) inspect(e)
  }
  new ResizeObserver(draw).observe(plot)
}
start().catch((error) => {
  console.error(error)
  $('explore').hidden = true
  $('status').hidden = false
  $('status').textContent =
    'Survey results could not load. Please refresh the page or visit the CCFRP data portal above.'
})
