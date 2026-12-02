"""Muestrea la altura media de edificios del GHSL (100 m) en el centroide de cada edificio OSM."""
import json, sys, statistics
import rasterio
from pyproj import Transformer

osm_path, tif_path, out_path = sys.argv[1:4]
snap = json.load(open(osm_path, encoding='utf8'))
to_moll = Transformer.from_crs('EPSG:4326', 'ESRI:54009', always_xy=True)
result, pairs = {}, []
with rasterio.open(tif_path) as src:
    band = src.read(1)
    nodata = src.nodata
    def sample(lon, lat):
        x, y = to_moll.transform(lon, lat)
        r, c = src.index(x, y)
        # media 3x3 ponderada para suavizar bordes de celda
        vals = []
        for dr in (-1, 0, 1):
            for dc in (-1, 0, 1):
                v = float(band[r + dr, c + dc])
                if v != nodata and v > 0:
                    vals.append(v * (2 if dr == dc == 0 else 1))
        w = sum(2 if (i == 4) else 1 for i in range(len(vals))) if vals else 0
        return sum(vals) / max(1, w) if vals else 0.0
    for e in snap['elements']:
        t = e.get('tags') or {}
        if not t.get('building'):
            continue
        geo = e.get('geometry') or []
        if not geo and e.get('members'):
            geo = [p for m in e['members'] if m.get('role') == 'outer' for p in (m.get('geometry') or [])]
        geo = [p for p in geo if p]
        if not geo:
            continue
        lat = sum(p['lat'] for p in geo) / len(geo)
        lon = sum(p['lon'] for p in geo) / len(geo)
        h = round(sample(lon, lat), 1)
        result[e['id']] = h
        known = t.get('height') or (float(t['building:levels']) * 3.1 if t.get('building:levels', '').replace('.', '').isdigit() else None)
        try:
            known = float(str(known).replace('m', '')) if known else None
        except ValueError:
            known = None
        if known:
            pairs.append((known, h))
json.dump(result, open(out_path, 'w'))
print('edificios', len(result), 'con referencia', len(pairs))
ks = [k for k, _ in pairs]; gs = [g for _, g in pairs]
print('OSM etiquetado  mediana %.1f' % statistics.median(ks), 'GHSL en esos puntos mediana %.1f' % statistics.median(gs))
print('correlación %.2f' % statistics.correlation(ks, gs))
print('GHSL global mediana %.1f p90 %.1f' % (statistics.median(result.values()), sorted(result.values())[int(len(result) * .9)]))
