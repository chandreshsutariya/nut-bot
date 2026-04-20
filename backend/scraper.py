import requests
from bs4 import BeautifulSoup
import re
import time
from typing import Dict, List, Any
from datetime import datetime

# In-memory caches to speed up requests during the same day
# Key: 'YYYY-MM-DD', Value: Menu Dict
MENU_CACHE = {}
# Key: 'RecNumAndPort', Value: { 'ingredients': str, 'is_swaminarayan': bool }
INGREDIENT_CACHE = {}

BASE_MENU_URL = "https://nutrition.umd.edu/longmenu.aspx"
BASE_LABEL_URL = "https://nutrition.umd.edu/label.aspx?RecNumAndPort="

LOCATIONS = {
    16: "South Campus",
    19: "Yahentamitsi Dining Hall",
    51: "251 North"
}

# Regex to find violations for Swaminarayan diet
VIOLATION_REGEX = re.compile(
    r'\b(egg|eggs|onion|onions|scallion|scallions|shallot|shallots|garlic|asafoetida|hing|beef|chicken|pork|fish|shrimp|crab|lamb|veal|turkey|meat|bacon|sausage|gelatin)\b',
    re.IGNORECASE
)

# Exception words that might contain "egg" like "eggplant" or "nutmeg"
# Safe words are sub-strings we should ignore.
SAFE_WORDS_REGEX = re.compile(r'\b(eggplant|nutmeg)\b', re.IGNORECASE)

def check_swaminarayan(ingredients_text: str) -> bool:
    if not ingredients_text:
        # If ingredients are empty/unknown, we probably shouldn't trust it, but typically fresh fruit might lack ingredients.
        # Let's say if it's completely empty, we allow it (risk of missing data, but user can see it).
        return True
    
    # Remove safe words so they don't trigger violations
    clean_text = SAFE_WORDS_REGEX.sub('', ingredients_text)
    
    match = VIOLATION_REGEX.search(clean_text)
    if match:
        return False
        
    return True

def get_item_details(rec_num: str) -> Dict[str, Any]:
    if rec_num in INGREDIENT_CACHE:
        return INGREDIENT_CACHE[rec_num]
        
    url = f"{BASE_LABEL_URL}{rec_num}"
    try:
        response = requests.get(url, headers={'User-Agent': 'Mozilla/5.0'})
        if response.status_code != 200:
            INGREDIENT_CACHE[rec_num] = {'ingredients': '', 'is_swaminarayan': False}
            return INGREDIENT_CACHE[rec_num]
            
        soup = BeautifulSoup(response.text, "html.parser")
        text = soup.get_text(separator=' ', strip=True)
        
        ingredients_str = ""
        idx = text.lower().find("ngredient")
        if idx != -1:
            # Try to grab up to 1000 characters after the word ingredient, stopping reasonably
            ingredients_str = text[idx:idx+1000]
        
        is_swam = check_swaminarayan(ingredients_str)
        
        res = {
            'ingredients': ingredients_str,
            'is_swaminarayan': is_swam
        }
        INGREDIENT_CACHE[rec_num] = res
        return res
        
    except Exception as e:
        print(f"Error fetching {rec_num}: {e}")
        return {'ingredients': '', 'is_swaminarayan': False}

def scrape_menus(date_str: str) -> Dict[str, Any]:
    if date_str in MENU_CACHE:
        return MENU_CACHE[date_str]
        
    result = {
        "date": date_str,
        "locations": {}
    }
    
    for loc_id, loc_name in LOCATIONS.items():
        url = f"https://nutrition.umd.edu/?locationNum={loc_id}"
        print(f"Scraping Location: {loc_name}")
        
        try:
            res = requests.get(url, headers={'User-Agent': 'Mozilla/5.0'})
            soup = BeautifulSoup(res.text, "html.parser")
            
            # The page puts menus in tabs "pane-1" (Breakfast), "pane-2" (Lunch), "pane-3" (Dinner)
            meals_data = {
                "Breakfast": "pane-1",
                "Lunch": "pane-2",
                "Dinner": "pane-3"
            }
            
            location_result = {}
            for meal_name, pane_id in meals_data.items():
                meal_items = []
                pane = soup.find("div", id=pane_id)
                if pane:
                    # Find all items inside the pane
                    links = pane.find_all("a")
                    for link in links:
                        href = link.get("href", "")
                        if "label.aspx?RecNumAndPort=" in href:
                            item_name = link.text.strip()
                            rec_num = href.split("RecNumAndPort=")[1]
                            
                            # Fetch details
                            details = get_item_details(rec_num)
                            
                            if details['is_swaminarayan']:
                                meal_items.append({
                                    "name": item_name,
                                    "recNum": rec_num,
                                    "ingredients": details['ingredients']
                                })
                
                location_result[meal_name] = meal_items
                
            result["locations"][loc_name] = location_result
            
        except Exception as e:
            print(f"Error scraping {loc_name}: {e}")
            result["locations"][loc_name] = {"Breakfast": [], "Lunch": [], "Dinner": []}
            
    MENU_CACHE[date_str] = result
    return result

if __name__ == '__main__':
    # Test script output
    today = datetime.now().strftime('%Y-%m-%d')
    res = scrape_menus(today)
    print(res)
