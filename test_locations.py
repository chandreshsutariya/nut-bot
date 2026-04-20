import urllib.request
from bs4 import BeautifulSoup
import re

url = "https://nutrition.umd.edu/"
req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
try:
    with urllib.request.urlopen(req) as response:
        html = response.read().decode('utf-8')
        soup = BeautifulSoup(html, "html.parser")
        
        # find all locations or menus
        locations = soup.find_all("div", class_=re.compile("location|dining|hall|facil", re.IGNORECASE))
        print("Classes roughly found:", len(locations))
        for l in soup.find_all('a'):
            if 'location' in l.get('href', '').lower() or 'facility' in l.get('href', '').lower():
                print(l.text, l['href'])
                
        # Look for headers
        for h in soup.find_all(['h2', 'h3']):
            print(h.name, h.text.strip())
except Exception as e:
    print("Error:", e)
