"""Generates a made-up vault export for browser tests (no real data).

Layout: CSV with semicolons and a BOM, like German Excel's "CSV UTF-8", columns in LastPass order plus owner.
"""
import csv

GROUPS = {  # group: number of logins
    'Banking': 12, 'Crypto': 6, 'Car': 3, 'Email': 8, 'Shopping': 10, 'Work & Career': 6, 'Other': 2,
}
NOTES = 4
PEOPLE = ('Alex', 'Sam')


def owner_for(i):
    if i % 7 == 0:
        return 'Shared'
    return PEOPLE[1] if i % 5 == 0 else PEOPLE[0]


def rows():
    out, i = [], 0
    for g, n in GROUPS.items():
        for k in range(n):
            i += 1
            slug = f'{g.split()[0].lower()}{k + 1}'
            out.append([f'https://{slug}.example/login', f'user{i}@example.org', f'Pw-{i:03d}-x7!Q', '', '',
                        f'{g} site {k + 1}', g, 1 if i % 9 == 0 else 0, owner_for(i)])
    for k in range(NOTES):
        i += 1
        out.append(['http://sn', '', '', '', f'Note body {k + 1}\nsecond line', f'Note {k + 1}', 'Secure Notes', 0, owner_for(i)])
    return out


def expected():
    r = rows()
    return {
        'total': len(r),
        'notes': NOTES,
        'owner2': sum(1 for x in r if x[8] == PEOPLE[1]),
        'shared': sum(1 for x in r if x[8] == 'Shared'),
        'groups': GROUPS,
    }


def write(path):
    with open(path, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.writer(f, delimiter=';')
        w.writerow(['url', 'username', 'password', 'totp', 'extra', 'name', 'grouping', 'fav', 'owner'])
        w.writerows(rows())
    return expected()
