import urllib.request
from bs4 import BeautifulSoup
import json

url = "https://nutrition.umd.edu/?locationNum=16"
req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
try:
    with urllib.request.urlopen(req) as response:
        html = response.read().decode('utf-8')
        soup = BeautifulSoup(html, "html.parser")
        
        pane = soup.find("div", id="pane-1")
        if pane:
            categories = {}
            current_category = "General"
            
            # The h3 and a tags are usually children or deeply nested?
            for tag in pane.find_all(['h6', 'h5', 'h4', 'h3', 'h2', 'a']):
                if tag.name.startswith('h'):
                    current_category = tag.text.strip()
                    if current_category not in categories:
                        categories[current_category] = []
                elif tag.name == 'a' and 'label.aspx' in tag.get('href', ''):
                    if current_category not in categories:
                        categories[current_category] = []
                    categories[current_category].append(tag.text.strip())
            
            print(json.dumps(categories, indent=2))
except Exception as e:
    print("Error:", e)
