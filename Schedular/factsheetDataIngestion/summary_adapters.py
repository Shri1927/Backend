"""Verified summary-only layouts; aggregate tables never become invented securities."""
import re

from .app import clean, normalized_name
from .extended_adapters import clip_text, find_number, line_words, number, published_rows


def arthaya_summary(page, data):
    text = page.get_text()
    data['AUM (INR Cr)'] = {
        'Month End AUM': find_number(text, r'(?<!A)AUM as on[^\n]*?:\s*[^\d\n]*([\d,.]+)\s*Cr'),
        'Monthly Average AUM': find_number(text, r'AAUM as on[^\n]*?:\s*[^\d\n]*([\d,.]+)\s*Cr'),
    }
    date = re.search(r'(?<!A)AUM as on\s+([^:\n]+)', text)
    if date:
        data['Portfolio Date'] = clean(date[1]).replace(',', '')
    left = clip_text(page, (8, 140, 157, 660))
    data['Fund Details']['Published Investment Strategy Details'] = left
    data['Fund Managers'] = [{'Name': clean(name), 'Role': 'Fund Manager'}
        for name in re.findall(r'Mr\.?\s+([A-Za-z][A-Za-z .]*?)(?=\$|\s+Over\b|\n)', text)]
    objective=[r for r in page.search_for('Investment Objective') if r.x0<30 and r.y0>150]
    inception=page.search_for('Date of Inception')
    if objective and inception:
        data['Investment Objective']=clean(clip_text(page,(8,objective[0].y1,157,inception[0].y0)))
    for _, words in line_words(page, (8, 270, 157, 360)):
        label = clean(' '.join(w[4] for w in words if number(w[4]) is None))
        values = [number(w[4]) for w in words if number(w[4]) is not None]
        if values and re.match(r'^(Regular|Direct) Plan', label):
            data['NAV'][label] = values[-1]
    for _, words in line_words(page, (8, 600, 157, 665)):
        label = clean(' '.join(w[4] for w in words if number(w[4]) is None)).rstrip(':')
        values = [number(w[4]) for w in words if '%' in w[4] and number(w[4]) is not None]
        if values and re.match(r'^(Regular|Direct) Plan', label):
            data['Base Expense Ratio (%)'][label] = values[-1]
    headings = page.search_for('% of Net Assets')
    if not headings:
        raise ValueError('Arthaya top-holdings table heading was not found')
    top = headings[0].y1 + 2
    rows = []
    for y, words in line_words(page, (170, top, 420, top + 155)):
        label = clean(' '.join(w[4] for w in words if (w[0]+w[2])/2 < 350))
        # A hidden "% to NAV" label overlaps one printed holding in this PDF.
        # Anchor the value on its numeric glyphs rather than joining that label.
        values = [w[4] for w in words if (w[0]+w[2])/2 >= 350 and number(w[4]) is not None]
        value = values[0] if len(values) == 1 else ''
        rows.append({'cells': [label, value]})
    holdings, derivatives, raw = [], [], []
    for row in rows:
        label, value = row['cells']
        weight = number(value)
        if not label or weight is None:
            continue
        raw.append({'Label': label, 'Values': [value], 'Page': page.number + 1})
        future = 'index' in label.lower() and re.search(r'\d{2}-\d{2}-\d{4}', label)
        category = 'Index Futures' if future else ('Treasury Bill' if 'T-BILL' in label.upper() else 'Equity & Equity Related')
        holding = {'Instrument': label, 'Category': category, 'Percent to Net Assets': weight,
                   'Aggregate': False, 'Source Page': page.number + 1}
        if future:
            holding['Derivative Type'] = 'Futures'
            derivatives.append(holding)
        else:
            holdings.append(holding)
    if len(holdings) + len(derivatives) != 10:
        raise ValueError('Expected ten printed Arthaya top positions, including derivatives')
    data['Derivative Portfolio'] = derivatives
    data['Portfolio Scope'] = 'Top 10 published positions; cash holdings and index futures stored separately'
    data['Published Portfolio Notes'] = ['The factsheet publishes top positions, not the complete security-level portfolio.']
    data['External Field Links'] = [link['uri'] for link in page.get_links() if link.get('uri')]
    return holdings, {}, raw


def titanium_allocator_summary(page, data):
    headers = page.search_for('Instruments')
    end = page.search_for('Net Assets')
    if not headers or not end:
        raise ValueError('Titanium allocator portfolio summary headings were not found')
    rows = published_rows(page, (190, headers[-1].y1 + 2, 550, end[-1].y1 + 3), (350, 465))
    holdings, totals, raw, derivatives = [], {}, [], []
    category = 'Published asset-class aggregate'
    for row in rows:
        label, market_value, value = row['cells']
        weight = number(value)
        key = normalized_name(label)
        if not label:
            continue
        if weight is None:
            if key in {'equity equity related', 'derivatives', 'commodities', 'invits', 'debt instruments'}:
                category = label
            continue
        raw.append({'Label': label, 'Values': [market_value, value], 'Page': page.number + 1})
        if key in {'portfolio total', 'net assets'}:
            totals[label] = weight
            continue
        if 'listed awaiting listing' in key:category='Equity & Equity Related'
        elif 'index stock future' in key:category='Index / Stock Futures'
        elif 'index stock option' in key:category='Index / Stock Options'
        elif 'commodity derivatives' in key:category='Commodity Derivatives'
        elif key=='invits':category='InvITs'
        elif 'non convertible' in key:category='Debt Instruments'
        elif 'money market instruments' in key:category='Money Market Instruments'
        elif key=='d repo':category='Repo'
        elif key=='net current liability':category='Cash & Cash Equivalents'
        holding = {'Instrument': label, 'Category': category, 'Percent to Net Assets': weight,
                   'Aggregate': True, 'Source Page': page.number + 1,
                   'Supplementary Fields': {'Published Value (INR)': market_value}}
        if category in {'Index / Stock Futures', 'Index / Stock Options', 'Commodity Derivatives'}:
            holding['Derivative Type'] = 'Futures' if 'Futures' in category else (
                'Options' if 'Options' in category else 'Commodity Derivatives')
            derivatives.append(holding)
        else:
            holdings.append(holding)
    if not holdings or 'Net Assets' not in totals:
        raise ValueError('Titanium allocator summary could not be read completely')
    data['Portfolio Scope'] = 'Published asset-class aggregates only; individual securities are not published in this factsheet'
    data['Derivative Portfolio'] = derivatives
    data['Published Portfolio Notes'] = ['Signed derivative overlays are stored separately from cash aggregates. No security holdings are inferred.']
    return holdings, totals, raw
