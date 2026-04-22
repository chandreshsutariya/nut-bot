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
    r'\b(egg|eggs|onion|onions|scallion|scallions|shallot|shallots|garlic|asafoetida|hing|beef|chicken|pork|fish|shrimp|crab|lamb|veal|turkey|meat|bacon|sausage|gelatin|ham|lard)\b',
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
            INGREDIENT_CACHE[rec_num] = {'ingredients': '', 'is_swaminarayan': False, 'nutrition': {'calories': 0, 'protein': 0, 'carbs': 0, 'fat': 0}}
            return INGREDIENT_CACHE[rec_num]
            
        soup = BeautifulSoup(response.text, "html.parser")
        text = soup.get_text(separator='\n', strip=True)
        
        ingredients_str = ""
        idx = text.lower().find("ngredient")
        if idx != -1:
            ingredients_str = text[idx:idx+1000]
        
        is_swam = check_swaminarayan(ingredients_str)
        
        nutrition_data = {
            "calories": 0.0,
            "protein": 0.0,
            "carbs": 0.0,
            "fat": 0.0
        }
        
        for line in text.split('\n'):
            line = line.strip()
            if line.startswith("Calories") and not line.startswith("Calories per serving") and "kcal" in line:
                match = re.search(r"Calories\s+([\d.]+)", line)
                if match: nutrition_data['calories'] = float(match.group(1))
            elif line.startswith("Protein"):
                match = re.search(r"Protein\s+([\d.]+)", line)
                if match: nutrition_data['protein'] = float(match.group(1))
            elif line.startswith("Carbohydrates") or (line.startswith("Total Carbohydrate") and "g" in line):
                match = re.search(r"(?:Carbohydrates|Total Carbohydrate\.?)\s*([\d.]+)", line)
                if match: nutrition_data['carbs'] = float(match.group(1))
            elif line.startswith("Fat") and not line.startswith("Fatty Acid"):
                match = re.search(r"Fat\s+([\d.]+)", line)
                if match: nutrition_data['fat'] = float(match.group(1))
        
        res = {
            'ingredients': ingredients_str,
            'is_swaminarayan': is_swam,
            'nutrition': nutrition_data
        }
        INGREDIENT_CACHE[rec_num] = res
        return res
        
    except Exception as e:
        print(f"Error fetching {rec_num}: {e}")
        return {'ingredients': '', 'is_swaminarayan': False, 'nutrition': {'calories': 0, 'protein': 0, 'carbs': 0, 'fat': 0}}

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
                categories = {}
                current_category = "General"
                
                pane = soup.find("div", id=pane_id)
                if pane:
                    for tag in pane.find_all(['h6', 'h5', 'h4', 'h3', 'h2', 'a']):
                        if tag.name.startswith('h'):
                            current_category = tag.text.strip()
                        elif tag.name == 'a' and "label.aspx?RecNumAndPort=" in tag.get("href", ""):
                            item_name = tag.text.strip()
                            rec_num = tag.get("href").split("RecNumAndPort=")[1]
                            
                            # Fetch details
                            details = get_item_details(rec_num)
                            
                            if details['is_swaminarayan']:
                                if current_category not in categories:
                                    categories[current_category] = []
                                categories[current_category].append({
                                    "name": item_name,
                                    "recNum": rec_num,
                                    "ingredients": details['ingredients'],
                                    "nutrition": details.get('nutrition', {'calories': 0, 'protein': 0, 'carbs': 0, 'fat': 0})
                                })
                
                # Filter out empty categories
                filtered_categories = {k: v for k, v in categories.items() if len(v) > 0}
                location_result[meal_name] = filtered_categories
                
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
