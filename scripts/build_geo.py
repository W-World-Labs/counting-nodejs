"""Build both country tables from a complete, ordered DB-IP country CSV on stdin."""
import csv
import ipaddress
import re
import sys

next_start = {4: 0, 6: 0}
with open('country4.bin', 'xb') as v4, open('country6.bin', 'xb') as v6:
    for start, end, code in csv.reader(sys.stdin):
        a, b = ipaddress.ip_address(start), ipaddress.ip_address(end)
        if a.version != b.version or not re.fullmatch('[A-Z]{2}', code):
            raise ValueError('Invalid country range')
        if next_start[a.version] != int(a) or a > b:
            raise ValueError('Missing or overlapping range')
        (v4 if a.version == 4 else v6).write(b.packed + code.encode('ascii'))
        next_start[a.version] = int(b) + 1
    if next_start != {4: 1 << 32, 6: 1 << 128}:
        raise ValueError('Incomplete input')
