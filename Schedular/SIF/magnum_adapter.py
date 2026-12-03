"""SBI's summary factsheet layout: published top ten, charts and annexure tables."""
import re
from datetime import datetime

try:
    from .app import clean, detect_known_funds
    from .extended_adapters import base_record, clip_text, line_words, number, published_rows, validate_extended
    from .fund_registry import FUND_HOUSES
except ImportError:
    from app import clean, detect_known_funds
    from extended_adapters import base_record, clip_text, line_words, number, published_rows, validate_extended
    from fund_registry import FUND_HOUSES


def legend_rows(page, rectangle, aligned=False):
    """Keep wrapped legend labels together; never infer values from wedge areas."""
    if aligned:
        lines = line_words(page, rectangle)
        anchors = []
        for y, words in lines:
            values = [number(word[4]) for word in words if number(word[4]) is not None]
            if values:
                if len(values) != 1:
                    raise ValueError('Ambiguous Magnum chart legend value')
                anchors.append({'y': y, 'value': values[0], 'parts': []})
        for y, words in lines:
            label = clean(' '.join(word[4] for word in words if number(word[4]) is None))
            if label and anchors:
                anchor = min(anchors, key=lambda row: abs(row['y'] - y))
                if abs(anchor['y'] - y) <= 12:
                    anchor['parts'].append((y, label))
        return {clean(' '.join(label for _, label in sorted(row['parts']))): row['value']
                for row in anchors if row['parts']}
    result = {}
    pending = []
    for _, words in line_words(page, rectangle):
        values = [number(word[4]) for word in words if number(word[4]) is not None]
        label = clean(' '.join(word[4] for word in words if number(word[4]) is None))
        if values:
            if len(values) != 1:
                raise ValueError('Ambiguous Magnum chart legend row')
            result[clean(' '.join([*pending, label]))] = values[0]
            pending = []
        elif label:
            pending.append(label)
    return result


def current_month_risk_candidates(page):
    """Read only Current Month, excluding the Previous Month risk values."""
    text = page.get_text()
    if not re.search(r'Changes in Risk\s*-?\s*Band', text, re.I):
        return []
    headings = [r for r in page.search_for('Current Month') if r.x0 > page.rect.width / 2]
    if not headings:
        return []
    heading = max(headings, key=lambda r: r.y0)
    candidates = []
    for y, words in line_words(page, (heading.x0 - 4, heading.y1, page.rect.width - 12, heading.y1 + 48)):
        text = clean(' '.join(w[4] for w in words))
        match = re.fullmatch(r'Level\s+([1-5])', text, re.I)
        if match:
            candidates.append({'level': int(match[1]), 'rectangle': [words[0][0], words[0][1], words[-1][2], words[-1][3]],
                               'page': page.number + 1, 'method': 'pdf-current-month-risk-table', 'caption': text})
    return candidates if len(candidates) == 2 else []


def extract_magnum_summary(document):
    groups = {}
    for page in document:
        names = [n for n in detect_known_funds(page.get_text()) if FUND_HOUSES[n] == 'SBI Mutual Fund']
        if len(names) == 1:
            groups.setdefault(names[0], []).append(page)
    funds = {}
    for name, pages in groups.items():
        main = next((p for p in pages if p.search_for('Top 10 Holdings') and 'AUM as on' in p.get_text()), None)
        if main is None:
            continue
        data = base_record(name, pages, main)
        text = main.get_text()
        aum = re.search(r'\bAUM as on\s+(\d{2}/\d{2}/\d{4}):\s*[^\d]*([\d,.]+)\s*Cr', text)
        aaum = re.search(r'\bAAUM as on\s+(\d{2}/\d{2}/\d{4}):\s*[^\d]*([\d,.]+)\s*Cr', text)
        if not aum or not aaum or aum[1] != aaum[1]:
            raise ValueError('Magnum AUM and AAUM reporting dates could not be verified')
        date = datetime.strptime(aum[1], '%d/%m/%Y').date()
        data['Portfolio Date'] = date.isoformat()
        data['AUM (INR Cr)'] = {'Month End AUM': number(aum[2]), 'Monthly Average AUM': number(aaum[2])}
        data['NAV'] = {label: float(value) for label, value in
                       re.findall(r'((?:Reg|Dir)-Plan-(?:IDCW|Growth))\s*([\d.]+)', text)}
        for plan in ('Regular', 'Direct'):
            expense = re.search(rf'\b{plan}:\s*([\d.]+)%\s*([\d.]+)%', text)
            if expense:
                data['Base Expense Ratio (%)'][plan + ' Plan'] = float(expense[2])
                data['Base Expense Ratio (%)'][plan + ' Plan TER'] = float(expense[1])
        left = clip_text(main, (15, 130, 162, 520))
        details = data['Fund Details']
        details['Published Fund Details'] = left
        objective = re.search(r'Investment objective:\s*(.*?)(?:Date of Inception|Benchmark Index|NAV)', left, re.I | re.S)
        if objective:
            data['Investment Objective'] = clean(objective[1])
        for _, words in line_words(main, (15, 130, 162, 355)):
            line = ' '.join(w[4] for w in words)
            if 'Date of Inception' in line:
                inception = re.search(r'\d{2}/\d{2}/\d{4}', line)
                if inception:
                    details['Inception Date'] = inception[0]
        benchmark = re.search(r'Benchmark Index\s*:?\s*(.*?)(?:NAV\s*:)', left, re.I | re.S)
        if benchmark:
            details['Benchmark'] = clean(benchmark[1])
        manager = re.search(r'(Mr\.\s+[^\n]+)\n([^\n]*years)\n([^\n]+)', text)
        if manager:
            data['Fund Managers'] = [{'Name': clean(manager[1]), 'Role': 'Fund Manager',
                                     'Experience': clean(manager[2]), 'Managing Since': clean(manager[3])}]
        minimum = re.search(r'Lump sum Amount:\s*[^\d]*([\d,]+)', text)
        if minimum:
            details['Minimum Investment'] = minimum[1]
        load_heading = main.search_for('Load Structure')[0]
        expense_top = min(r.y0 for r in main.search_for('Expense Ratio') if r.y0 > load_heading.y1)
        load = clip_text(main, (15, load_heading.y1, 162, expense_top))
        if 'Exit Load' in load:
            details['Load Structure'] = clean(load[load.index('Exit Load'):])
        quants = {}
        for label in ('Modified Duration', 'Average Maturity', 'Macaulay Duration', 'Yield to Maturity'):
            match = re.search(rf'{label}\^?\s+([\d.]+\s*(?:years|%))', text)
            if match:
                quants[label] = clean(match[1])
        if quants:
            data['Statistical Debt Indicators'] = quants
        turnover = {}
        for label in ('Equity Turnover', 'Gross Exposure Turnover'):
            match = re.search(re.escape(label).replace(r'\ ', r'\s+') + r'\s+([\d.]+)', text)
            if match:
                turnover[label + ' (Annualized)'] = float(match[1])
        if turnover:
            data['Published Portfolio Quants'] = turnover
        heading = main.search_for('Top 10 Holdings')[0]
        percent = next(r for r in main.search_for('% to NAV') if abs(r.y0 - heading.y0) < 5)
        bottom = min(r.y0 for r in main.search_for('Additional Information') if r.y0 > heading.y1)
        rows = published_rows(main, (heading.x0 - 3, heading.y1 + 1, percent.x1 + 4, bottom - 5), (percent.x0 - 4,))
        data['Portfolio'] = [{'Instrument': row['cells'][0], 'Category': 'Published Top Holdings',
                              'Percent to Net Assets': number(row['cells'][1]), 'Source Page': row['page']}
                             for row in rows if number(row['cells'][1]) is not None]
        data['Published Portfolio Rows'] = rows
        data['Portfolio Scope'] = 'Top 10 published holdings; complete holdings are available at the linked official portfolio disclosure'
        data['External Field Links'] = [{'Field': 'Detailed Investment in Securities',
                                        'URL': 'https://www.sbimf.com/magnumsif-portfolios'}]
        sector = main.search_for('Allocation of Net Asset by Sectors')[0]
        cap = [r for r in main.search_for('Market Capitalization') if r.x0 > 400 and r.y0 > 500]
        data['Sector Allocation (%)'] = legend_rows(main, (175, sector.y1, 430 if cap else 580, 760))
        if cap:
            values = legend_rows(main, (445, cap[0].y1 + 65, 580, 760), aligned=True)
            data['Market Capitalization (%)'] = {k: v for k, v in values.items() if k in ('Large Cap', 'Mid Cap', 'Small Cap')}
            data['Published Derivative and Cash Rows'] = [
                {'cells': [k, str(v)], 'page': main.number + 1}
                for k, v in values.items() if k not in data['Market Capitalization (%)']]
        for page in pages:
            for title, field, rect in [
                ('Allocation of Net Asset by Asset Class', 'Asset Allocation (%)', (150, 105, 282, 224)),
                ('Allocation of Net Assets by Credit Rating', 'Rating Profile (%)', (425, 105, 560, 224)),
            ]:
                if page.search_for(title):
                    data[field] = legend_rows(page, rect, aligned=True)
            risk = current_month_risk_candidates(page)
            if risk:
                data['Risk Band & Strategy'] = {'Investment Strategy Risk Band': f"Level {risk[0]['level']}",
                    'Benchmark Risk Band': f"Level {risk[1]['level']}", 'Benchmark': details.get('Benchmark'),
                    'Risk Band As Of': date.isoformat()}
                data.setdefault('Supplementary Fields', {})['Current Month Risk Table'] = risk
        performance = re.search(r'Since Inception\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)', text)
        if performance:
            data['Scheme Performance'] = [{'Period': 'Since Inception',
                'Regular Plan - Growth': float(performance[1]), 'Direct Plan - Growth': float(performance[2]),
                'Benchmark': float(performance[3])}]
        validate_extended(name, data, 'sbi_magnum_summary_v2', top_only=True)
        checks = data['Extraction Validation']['Checks']
        checks['four_nav_options'] = len(data['NAV']) == 4
        checks['both_plan_expense_ratios'] = len(data['Base Expense Ratio (%)']) == 4
        checks['positive_aum'] = all(value > 0 for value in data['AUM (INR Cr)'].values())
        if not all(checks[key] for key in ('four_nav_options', 'both_plan_expense_ratios', 'positive_aum')):
            data['Extraction Validation']['Errors'].append('Magnum NAV, expenses or AUM are incomplete.')
            data['Extraction Validation']['Status'] = 'failed'
        data['Extraction Validation']['Warnings'].append('Only the ten published holdings are extracted; no full portfolio is inferred.')
        if data['Extraction Validation']['Status'] == 'passed':
            data['Extraction Validation']['Status'] = 'passed_with_warnings'
        funds[name] = data
    return funds
