"""Apex multi-page factsheets: attribute each strategy and signed exposure separately."""
import re
import unicodedata

try:
    from .app import clean, detect_known_funds
    from .extended_adapters import base_record, clip_text, number, published_rows, validate_extended
    from .fund_registry import FUND_HOUSES
    from .date_utils import parse_portfolio_as_of
except ImportError:
    from app import clean, detect_known_funds
    from extended_adapters import base_record, clip_text, number, published_rows, validate_extended
    from fund_registry import FUND_HOUSES
    from date_utils import parse_portfolio_as_of


HOUSE = 'Aditya Birla Sun Life Mutual Fund'


def sections(document):
    groups = {}
    current = None
    annexure = []
    for page in document:
        text = page.get_text()
        if re.search(r'Performance Of Other Schemes', text, re.I):
            annexure.append(page)
            current = None
            continue
        names = [name for name in detect_known_funds(text) if FUND_HOUSES[name] == HOUSE]
        if len(names) > 1:
            current = None  # Shared marketing pages are not a strategy's portfolio.
            continue
        if len(names) == 1:
            current = names[0]
        if current:
            groups.setdefault(current, []).append(page)
    return groups, annexure


def headings(page):
    result = []
    for block in page.get_text('dict')['blocks']:
        for line in block.get('lines', []):
            for span in line['spans']:
                label = clean(span['text'])
                if re.match(r'^(?:EQUITY & EQUITY RELATED|HEDGING POSITION THROUGH OPTIONS|FIXED INCOME\b|OTHERS(?:\s*:|$))', label):
                    result.append((label, span['bbox']))
    return result


def position_rows(page, rect, cut, category, derivatives=False):
    rows = []
    for row in published_rows(page, rect, (cut,)):
        label, value = row['cells']
        weight = number(value)
        if not label or weight is None or not value.endswith('%'):
            continue
        rating = re.search(r'\((AAA|AA[+-]?|A[+-]?|SOV)\)', label)
        item = {'Instrument': label, 'Category': category,
                'Percent to Net Assets': weight, 'Source Page': page.number + 1}
        if rating:
            item['Rating'] = rating[1]
        if derivatives:
            item['Derivative Type'] = 'Option'
        rows.append(item)
    return rows


def extract_positions(pages, data):
    for page in pages:
        labels = headings(page)
        root = next(((label, rect) for label, rect in labels
                     if label.startswith(('EQUITY & EQUITY RELATED', 'HEDGING POSITION'))), None)
        if root is None:
            continue
        label, rect = root
        other = [(text, box) for text, box in labels if text.startswith(('FIXED INCOME', 'OTHERS'))]
        bottom = min((box[1] for _, box in other), default=page.rect.height - 25) - 3
        derivative = label.startswith('HEDGING')
        category = 'Hedging Position Through Options' if derivative else 'Equity & Equity Related'
        target = data['Derivative Portfolio'] if derivative else data['Portfolio']
        for left, right, cut in ((20, 290, 250), (300, 580, 520)):
            target.extend(position_rows(page, (left, rect[3] + 5, right, bottom), cut, category, derivative))
        total = re.search(r':\s*([\d.]+)%', label)
        if total and not derivative:
            data['Portfolio Totals (%)'][category] = float(total[1])
        for text, box in other:
            left, right, cut = (20, 290, 250) if box[0] < page.rect.width / 2 else (300, 580, 520)
            footers = page.search_for('Issuer(s) / Stock(s)')
            end = min((r.y0 for r in footers if r.y0 > box[3] and left <= r.x0 < right),
                      default=page.rect.height - 25)
            category = 'Fixed Income' if text.startswith('FIXED INCOME') else 'Others'
            data['Portfolio'].extend(position_rows(page, (left, box[3] + 5, right, end - 2), cut, category))
            total = re.search(r':\s*([\d.]+)%', text)
            if total:
                data['Portfolio Totals (%)'][category] = float(total[1])


def extract_metrics(page, data):
    for table in page.find_tables().tables:
        rows = table.extract()
        if not rows or not rows[0]:
            continue
        heading = clean(rows[0][0] or '')
        if heading == 'Name' and len(rows[0]) == 2:
            details = {clean(row[0]): clean(row[1] or '') for row in rows if len(row) == 2 and row[0]}
            data['Fund Details'].update(details)
            data['Fund Details']['Minimum Investment'] = details.get('Minimum Application Amount')
            data['Fund Details']['Subscription / Redemption Frequency'] = (
                f"Subscription: {details.get('Subscription Frequency', '')}; "
                f"Redemption: {details.get('Redemption Frequency', '')}")
            data['Fund Managers'] = [
                {'Name': clean(name), 'Role': 'Fund Manager', 'Managing Since': clean(since)}
                for name, since in re.findall(r'(?:Mr|Ms|Mrs)\.\s*(.*?)\s*\(Since\s+([^)]*)\)',
                                               details.get('Fund Manager', ''), re.I)]
            objective = page.search_for('Investment Objective')
            scheme_details = page.search_for('Scheme Details')
            if objective and scheme_details:
                data['Investment Objective'] = clean(clip_text(page, (
                    27, objective[0].y1 + 2, 568, scheme_details[0].y0 - 3)))
        elif heading.startswith(('NAV as on', 'AUM as on', 'BER')):
            for row in rows[1:]:
                if len(row) != 2 or not row[0] or number(row[1] or '') is None:
                    continue
                label, value = clean(row[0]), number(row[1])
                if heading.startswith('NAV'):
                    data['NAV'][label] = value
                elif heading.startswith('AUM'):
                    data['AUM (INR Cr)'][label] = value
                elif label in ('Regular', 'Direct'):
                    data['Base Expense Ratio (%)'][label + ' Plan'] = value
        elif rows[0][:2] == ['Strategy', 'Exposure (%)']:
            for row in rows[1:]:
                if len(row) == 2 and number(row[1] or '') is not None:
                    label, value = clean(row[0]), number(row[1])
                    data['Portfolio Summary (%)'][label] = value
                    if label not in ('Net Equity Exposure', 'Total'):
                        data['Asset Allocation (%)'][label] = value
        elif heading.startswith('Apex ') and len(rows) > 1 and len(rows[1]) == 3:
            label = clean(rows[1][2] or '')
            benchmark = re.sub(r'^Benchmark\s+Risk\s*-?\s*band\s*', '', label, flags=re.I)
            if benchmark and benchmark != label:
                data['Risk Band & Strategy']['Benchmark'] = benchmark
                if benchmark != data['Fund Details'].get('Benchmark'):
                    data.setdefault('Supplementary Fields', {})['Published Benchmark Conflict'] = {
                        'Scheme Details': data['Fund Details'].get('Benchmark'),
                        'Product Labelling': benchmark, 'Source Page': page.number + 1}
    text = unicodedata.normalize('NFKC', page.get_text())
    if page.search_for('Scheme Performance as on'):
        matches = re.findall(
            r'(Apex[^\n]+Plan \(Growth\)|Benchmark - [^\n]+)\s*'
            r'Simple Annualized Returns\s*([+-]?[\d.]+)%\s*([+-]?[\d.]+)%', text)
        benchmark = next((values for label, *values in matches if label.startswith('Benchmark')), None)
        for label, *values in matches:
            for index, period in enumerate(('6 Months', 'Since Inception')):
                row = {'Scheme': clean(label), 'Period': period,
                       'Simple Annualized Return (%)': float(values[index])}
                if benchmark and not label.startswith('Benchmark'):
                    row['Benchmark Return (%)'] = float(benchmark[index])
                data.setdefault('Scheme Performance', []).append(row)
    if 'Debt Ratios' in text:
        values = {}
        for label, pattern in (
            ('Average Maturity (Yrs)', r'Average Maturity \(Yrs\)'),
            ('Modified Duration (Yrs)', r'Modified Duration \(Yrs\)'),
            ('Macaulay Duration (Yrs)', r'Mac(?:au|u)lay Duration \(Yrs\)'),
            ('YTM (%)', r'YTM\$?\(%\)'),
        ):
            match = re.search(pattern + r'\s*(\d+(?:\.\d+)?)', text)
            if match:
                values[label] = float(match[1])
        data['Debt Portfolio Quants'] = values
    # Preserve explicitly approximate exposure as text, never as an exact asset weight.
    exposure = re.search(r'NET EQUITY EXPOSURE\s*:\s*(~?[\d.]+%)', text)
    if exposure:
        data.setdefault('Supplementary Fields', {})['Published Net Equity Exposure'] = exposure[1]


def extract_apex(document):
    groups, annexure = sections(document)
    funds = {}
    for name, pages in groups.items():
        main = next((page for page in pages if page.search_for('Scheme Details')), None)
        if main is None:
            continue
        data = base_record(name, pages, main)
        data.update({'Derivative Portfolio': [], 'Portfolio Summary (%)': {},
                     'Portfolio Scope': 'Published signed positions; option hedges retained separately',
                     'Shared Annexure Pages': [{'Page': page.number + 1, 'Text': page.get_text()} for page in annexure]})
        dates = {match[1] for page in pages for match in re.finditer(
            r'Portfolio(?: Summary)? as on\s+([A-Za-z]+\s+\d{1,2},\s*20\d{2})', page.get_text(), re.I)}
        if len(dates) != 1:
            raise ValueError('Apex portfolio reporting date is missing or ambiguous')
        date = parse_portfolio_as_of(dates.pop())
        if date is None:
            raise ValueError('Invalid Apex portfolio date')
        data['Portfolio Date'] = date.isoformat()
        data['Risk Band & Strategy'] = {'Risk Band As Of': date.isoformat()}
        for page in pages:
            extract_metrics(page, data)
        extract_positions(pages, data)
        validate_extended(name, data, 'apex_multi_page_v1')
        if data.get('Supplementary Fields', {}).get('Published Benchmark Conflict'):
            validation = data['Extraction Validation']
            if validation['Status'] == 'passed':
                validation['Status'] = 'passed_with_warnings'
            validation['Warnings'].append(
                'The PDF publishes different benchmark names in Scheme Details and Product Labelling; both are retained.')
        funds[name] = data
    return funds
