document.addEventListener('DOMContentLoaded', () => {
    const hostname = window.location.hostname;
    const isLocal = hostname === 'localhost' || hostname === '127.0.0.1' || window.location.protocol === 'file:';
    const isRender = hostname.endsWith('.onrender.com');

    let API_URL;
    if (isLocal) {
        API_URL = "http://localhost:9088/api/menu";
    } else if (isRender) {
        API_URL = "https://nut-bot-api.onrender.com/api/menu";
    } else {
        // On a server, the backend runs beside this page on port 9088
        API_URL = `http://${hostname}:9088/api/menu`;
    }

    console.log("Current Environment - isLocal:", isLocal, "isRender:", isRender);
    console.log("Using API_URL:", API_URL);
    const loader = document.getElementById('loader');
    const content = document.getElementById('content');
    const menuContainer = document.getElementById('menu-container');
    const summaryContainer = document.getElementById('summary-container');
    const tabs = document.querySelectorAll('.tab-btn');
    const currentDateEl = document.getElementById('current-date');

    let menuData = null; ``
    let currentLoc = "South Campus";

    // Format date beautifully
    const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
    currentDateEl.textContent = new Date().toLocaleDateString(undefined, options);

    // Meal Builder State and DOM
    let currentMeal = JSON.parse(localStorage.getItem('nutbot_current_meal')) || [];
    let savedMeals = JSON.parse(localStorage.getItem('nutbot_saved_meals')) || [];
    let calorieGoal = parseInt(localStorage.getItem('nutbot_cal_goal')) || 2000;
    let proteinGoal = parseInt(localStorage.getItem('nutbot_pro_goal')) || 150;
    let carbsGoal = parseInt(localStorage.getItem('nutbot_car_goal')) || 250;
    let fatGoal = parseInt(localStorage.getItem('nutbot_fat_goal')) || 70;
    let isPinned = localStorage.getItem('nutbot_meal_pinned') === 'true';

    const mealPanel = document.querySelector('.meal-builder-panel');
    const pinBtn = document.getElementById('pin-meal-btn');

    // Macro Inputs
    const goalInput = document.getElementById('calorie-goal');
    const proInput = document.getElementById('protein-goal');
    const carInput = document.getElementById('carbs-goal');
    const fatInput = document.getElementById('fat-goal');

    // Macro Progress
    const calProgress = document.getElementById('calorie-progress');
    const proProgress = document.getElementById('protein-progress');
    const carProgress = document.getElementById('carbs-progress');
    const fatProgress = document.getElementById('fat-progress');

    const totCalEl = document.getElementById('tot-cal');
    const totProEl = document.getElementById('tot-pro');
    const totCarEl = document.getElementById('tot-car');
    const totFatEl = document.getElementById('tot-fat');

    const mealCartItems = document.getElementById('meal-cart-items');
    const saveMealBtn = document.getElementById('save-meal-btn');
    const clearMealBtn = document.getElementById('clear-meal-btn');

    // Setup initial pin state
    if (isPinned) {
        mealPanel.classList.add('pinned');
        pinBtn.classList.add('active');
    }

    pinBtn.addEventListener('click', () => {
        isPinned = !isPinned;
        localStorage.setItem('nutbot_meal_pinned', isPinned);
        mealPanel.classList.toggle('pinned', isPinned);
        pinBtn.classList.toggle('active', isPinned);
    });

    goalInput.value = calorieGoal;
    goalInput.addEventListener('change', (e) => {
        calorieGoal = parseInt(e.target.value) || 2000;
        localStorage.setItem('nutbot_cal_goal', calorieGoal);
        updateMealCartUI();
    });

    proInput.value = proteinGoal;
    proInput.addEventListener('change', (e) => {
        proteinGoal = parseInt(e.target.value) || 150;
        localStorage.setItem('nutbot_pro_goal', proteinGoal);
        updateMealCartUI();
    });

    carInput.value = carbsGoal;
    carInput.addEventListener('change', (e) => {
        carbsGoal = parseInt(e.target.value) || 250;
        localStorage.setItem('nutbot_car_goal', carbsGoal);
        updateMealCartUI();
    });

    fatInput.value = fatGoal;
    fatInput.addEventListener('change', (e) => {
        fatGoal = parseInt(e.target.value) || 70;
        localStorage.setItem('nutbot_fat_goal', fatGoal);
        updateMealCartUI();
    });

    const includeInput = document.getElementById('include-filter');
    const excludeInput = document.getElementById('exclude-filter');
    const includeContainer = document.getElementById('include-tags-container');
    const excludeContainer = document.getElementById('exclude-tags-container');

    const requireDietInput = document.getElementById('require-diet-filter');
    const excludeDietInput = document.getElementById('exclude-diet-filter');
    const requireDietContainer = document.getElementById('require-diet-container');
    const excludeDietContainer = document.getElementById('exclude-diet-container');

    let includeTerms = [];
    let excludeTerms = [];
    let requireDietTerms = [];
    let excludeDietTerms = [];

    function renderTags() {
        // Clear existing tags (keep only the input)
        includeContainer.querySelectorAll('.filter-tag').forEach(e => e.remove());
        excludeContainer.querySelectorAll('.filter-tag').forEach(e => e.remove());
        requireDietContainer.querySelectorAll('.filter-tag').forEach(e => e.remove());
        excludeDietContainer.querySelectorAll('.filter-tag').forEach(e => e.remove());

        includeTerms.forEach((term, index) => {
            const tag = document.createElement('div');
            tag.className = 'filter-tag';
            tag.innerHTML = `${term} <span data-index="${index}" data-type="include">&times;</span>`;
            includeContainer.insertBefore(tag, includeInput);
        });

        excludeTerms.forEach((term, index) => {
            const tag = document.createElement('div');
            tag.className = 'filter-tag';
            tag.innerHTML = `${term} <span data-index="${index}" data-type="exclude">&times;</span>`;
            excludeContainer.insertBefore(tag, excludeInput);
        });

        requireDietTerms.forEach((term, index) => {
            const tag = document.createElement('div');
            tag.className = 'filter-tag';
            tag.innerHTML = `${term} <span data-index="${index}" data-type="reqDiet">&times;</span>`;
            requireDietContainer.insertBefore(tag, requireDietInput);
        });

        excludeDietTerms.forEach((term, index) => {
            const tag = document.createElement('div');
            tag.className = 'filter-tag';
            tag.innerHTML = `${term} <span data-index="${index}" data-type="excDiet">&times;</span>`;
            excludeDietContainer.insertBefore(tag, excludeDietInput);
        });
    }

    function handleTagInput(e, type) {
        if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault();
            const val = e.target.value.toLowerCase().trim().replace(/,/g, '');
            if (val) {
                if (type === 'include' && !includeTerms.includes(val)) {
                    includeTerms.push(val);
                } else if (type === 'exclude' && !excludeTerms.includes(val)) {
                    excludeTerms.push(val);
                }
            }
            e.target.value = '';
            renderTags();
            handleFilterChange();
        }
    }

    function handleSelectChange(e, type) {
        const val = e.target.value;
        if (val) {
            if (type === 'reqDiet' && !requireDietTerms.includes(val)) {
                requireDietTerms.push(val);
            } else if (type === 'excDiet' && !excludeDietTerms.includes(val)) {
                excludeDietTerms.push(val);
            }
            e.target.value = '';
            renderTags();
            handleFilterChange();
        }
    }

    includeInput.addEventListener('keydown', (e) => handleTagInput(e, 'include'));
    excludeInput.addEventListener('keydown', (e) => handleTagInput(e, 'exclude'));
    requireDietInput.addEventListener('change', (e) => handleSelectChange(e, 'reqDiet'));
    excludeDietInput.addEventListener('change', (e) => handleSelectChange(e, 'excDiet'));

    // Handle tag deletion
    document.addEventListener('click', (e) => {
        if (e.target.tagName === 'SPAN' && e.target.parentElement.classList.contains('filter-tag')) {
            const index = e.target.getAttribute('data-index');
            const type = e.target.getAttribute('data-type');
            if (type === 'include') {
                includeTerms.splice(index, 1);
            } else if (type === 'exclude') {
                excludeTerms.splice(index, 1);
            } else if (type === 'reqDiet') {
                requireDietTerms.splice(index, 1);
            } else if (type === 'excDiet') {
                excludeDietTerms.splice(index, 1);
            }
            renderTags();
            handleFilterChange();
        }
    });

    // Debounce timer for filtering
    let filterTimeout = null;

    function handleFilterChange() {
        if (filterTimeout) clearTimeout(filterTimeout);
        filterTimeout = setTimeout(() => {
            renderMenu(currentLoc);
        }, 300);
    }

    function updateMealCartUI() {
        localStorage.setItem('nutbot_current_meal', JSON.stringify(currentMeal));

        // Calculate totals
        let tCal = 0, tPro = 0, tCar = 0, tFat = 0;
        currentMeal.forEach(i => {
            tCal += (i.nutrition.calories || 0);
            tPro += (i.nutrition.protein || 0);
            tCar += (i.nutrition.carbs || 0);
            tFat += (i.nutrition.fat || 0);
        });

        totCalEl.textContent = tCal.toFixed(1);
        totProEl.textContent = tPro.toFixed(1);
        totCarEl.textContent = tCar.toFixed(1);
        totFatEl.textContent = tFat.toFixed(1);

        // Progress bars
        let cPerc = Math.min(100, Math.max(0, (tCal / calorieGoal) * 100));
        calProgress.style.width = cPerc + "%";
        if (tCal > calorieGoal) calProgress.classList.add("over-goal");
        else calProgress.classList.remove("over-goal");

        let pPerc = Math.min(100, Math.max(0, (tPro / proteinGoal) * 100));
        proProgress.style.width = pPerc + "%";
        if (tPro > proteinGoal) proProgress.classList.add("over-goal");
        else proProgress.classList.remove("over-goal");

        let carPerc = Math.min(100, Math.max(0, (tCar / carbsGoal) * 100));
        carProgress.style.width = carPerc + "%";
        if (tCar > carbsGoal) carProgress.classList.add("over-goal");
        else carProgress.classList.remove("over-goal");

        let fPerc = Math.min(100, Math.max(0, (tFat / fatGoal) * 100));
        fatProgress.style.width = fPerc + "%";
        if (tFat > fatGoal) fatProgress.classList.add("over-goal");
        else fatProgress.classList.remove("over-goal");

        const mealItemCountEl = document.getElementById('meal-item-count');
        if (mealItemCountEl) mealItemCountEl.textContent = `(${currentMeal.length} items)`;

        // Render Items
        mealCartItems.innerHTML = '';
        if (currentMeal.length === 0) {
            mealCartItems.innerHTML = '<p class="empty-cart-msg">Your meal is empty. Add items from the menu below!</p>';
            saveMealBtn.disabled = true;
        } else {
            saveMealBtn.disabled = false;

            // Group by meal
            const grouped = {
                "Breakfast": [],
                "Lunch": [],
                "Dinner": [],
                "Other": []
            };
            currentMeal.forEach(item => {
                const mp = item.mealPeriod || "Other";
                if (!grouped[mp]) grouped[mp] = [];
                grouped[mp].push(item);
            });

            for (const [mp, items] of Object.entries(grouped)) {
                if (items.length > 0) {
                    const header = document.createElement('div');
                    header.innerHTML = `<h5 style="margin-top: 10px; margin-bottom: 5px; color: var(--text-main); font-size: 0.95rem; border-bottom: 1px solid var(--card-border); padding-bottom: 4px;">${mp}</h5>`;
                    mealCartItems.appendChild(header);

                    items.forEach((item) => {
                        const idx = currentMeal.indexOf(item);
                        const el = document.createElement('div');
                        el.className = 'cart-item';
                        el.innerHTML = `
                            <div style="flex: 1;">
                                <strong>${item.name}</strong> 
                                <div style="font-size:0.75rem; color:var(--text-muted); margin-top:2px; display:flex; gap: 8px;">
                                    <span>🔥 ${item.nutrition.calories} kcal</span>
                                    <span>🥩 ${item.nutrition.protein}g P</span>
                                    <span>🍞 ${item.nutrition.carbs}g C</span>
                                    <span>🥑 ${item.nutrition.fat}g F</span>
                                </div>
                            </div>
                            <button class="cart-item-remove" data-index="${idx}">&times;</button>
                        `;
                        mealCartItems.appendChild(el);
                    });
                }
            }

            // Re-bind removes
            mealCartItems.querySelectorAll('.cart-item-remove').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    const idx = parseInt(e.target.getAttribute('data-index'));
                    currentMeal.splice(idx, 1);
                    updateMealCartUI();
                });
            });
        }

        // Update all + buttons dynamically
        const activePairs = currentMeal.map(m => m.recNum + "-" + m.mealPeriod);
        document.querySelectorAll('.add-to-meal-btn').forEach(btn => {
            const recNum = btn.getAttribute('data-recnum');
            const mealP = btn.getAttribute('data-meal');
            if (activePairs.includes(recNum + "-" + mealP)) {
                btn.innerHTML = '✓';
                btn.classList.add('added');
                btn.title = `Remove from ${mealP}`;
            } else {
                btn.innerHTML = mealP.charAt(0);
                btn.classList.remove('added');
                btn.title = `Add to ${mealP}`;
            }
        });
    }

    clearMealBtn.addEventListener('click', () => {
        currentMeal = [];
        updateMealCartUI();
    });

    saveMealBtn.addEventListener('click', () => {
        if (currentMeal.length === 0) return;
        const mealObj = {
            id: Date.now(),
            date: new Date().toLocaleDateString(),
            items: [...currentMeal]
        };
        savedMeals.push(mealObj);
        localStorage.setItem('nutbot_saved_meals', JSON.stringify(savedMeals));
        currentMeal = []; // clear current
        updateMealCartUI();
        renderSavedMeals();
    });

    const savedMealsContainer = document.getElementById('saved-meals-container');
    const savedMealsList = document.getElementById('saved-meals-list');

    document.getElementById('view-saved-meals').addEventListener('click', () => {
        savedMealsContainer.classList.toggle('hidden');
        renderSavedMeals();
    });

    function renderSavedMeals() {
        savedMealsList.innerHTML = '';
        if (savedMeals.length === 0) {
            savedMealsList.innerHTML = '<p style="color:var(--text-muted);">No saved meals found.</p>';
            return;
        }
        // render backwards
        for (let i = savedMeals.length - 1; i >= 0; i--) {
            const sm = savedMeals[i];
            let tCal = 0, tPro = 0, tCar = 0, tFat = 0;
            sm.items.forEach(it => {
                tCal += (it.nutrition.calories || 0);
                tPro += (it.nutrition.protein || 0);
                tCar += (it.nutrition.carbs || 0);
                tFat += (it.nutrition.fat || 0);
            });

            // Group by meal period
            const grouped = {
                "Breakfast": [],
                "Lunch": [],
                "Dinner": [],
                "Other": []
            };
            sm.items.forEach(it => {
                const mp = it.mealPeriod || "Other";
                if (!grouped[mp]) grouped[mp] = [];
                grouped[mp].push(it);
            });

            let itemHTML = "";
            for (const [mp, items] of Object.entries(grouped)) {
                if (items.length > 0) {
                    itemHTML += `<li style="list-style-type: none; margin-top: 10px; margin-bottom: 4px; border-bottom: 1px solid var(--card-border); padding-bottom: 2px; font-weight: bold; color: var(--text-main); font-size: 0.95rem; margin-left: -1.5rem;">${mp}</li>`;
                    items.forEach(it => {
                        const nut = it.nutrition || {};
                        itemHTML += `<li style="margin-bottom: 6px;">
                            ${it.name} <div style="font-size:0.75rem; color:var(--text-muted); margin-top:2px;">
                            🔥 ${nut.calories || 0} kcal &nbsp;|&nbsp; 🥩 ${nut.protein || 0}g P &nbsp;|&nbsp; 🍞 ${nut.carbs || 0}g C &nbsp;|&nbsp; 🥑 ${nut.fat || 0}g F</div>
                        </li>`;
                    });
                }
            }

            const card = document.createElement('div');
            card.className = 'saved-meal-card';
            card.innerHTML = `
                <div class="saved-meal-header">
                    <span>Meal from ${sm.date}</span>
                    <span class="saved-meal-delete" data-index="${i}">&times; Delete</span>
                </div>
                <div style="font-size:0.85rem; color:var(--text-main); margin-bottom: 0.5rem; padding-bottom: 0.5rem; border-bottom: 1px dashed var(--card-border);">
                    <strong>Daily Totals:</strong><br>
                    🔥 ${tCal.toFixed(1)} kcal &nbsp;|&nbsp; 🥩 ${tPro.toFixed(1)}g P &nbsp;|&nbsp; 🍞 ${tCar.toFixed(1)}g C &nbsp;|&nbsp; 🥑 ${tFat.toFixed(1)}g F
                </div>
                <ul style="padding-left:1.5rem; font-size:0.9rem; color:var(--text-main);">
                    ${itemHTML}
                </ul>
            `;
            savedMealsList.appendChild(card);
        }

        savedMealsList.querySelectorAll('.saved-meal-delete').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const idx = parseInt(e.target.getAttribute('data-index'));
                savedMeals.splice(idx, 1);
                localStorage.setItem('nutbot_saved_meals', JSON.stringify(savedMeals));
                renderSavedMeals();
            });
        });
    }

    // Run initial UI updates
    updateMealCartUI();

    // Fetch data from FastAPI backend
    async function fetchMenu() {
        try {
            const response = await fetch(API_URL);
            if (!response.ok) throw new Error("Failed to fetch");
            menuData = await response.json();

            loader.classList.add('hidden');
            content.classList.remove('hidden');

            renderMenu(currentLoc);
        } catch (error) {
            console.error("Error fetching menu:", error);
            loader.innerHTML = `<p style="color: #e53e3e;">Failed to load menus. Please ensure the backend server is running.</p>`;
        }
    }

    // Render logic
    function renderMenu(locationName) {
        menuContainer.innerHTML = ''; // clear

        if (!menuData || !menuData.locations[locationName]) {
            menuContainer.innerHTML = '<p>No data available for this location today.</p>';
            return;
        }

        const locationMeals = menuData.locations[locationName];
        const mealOrder = ['Breakfast', 'Brunch', 'Lunch', 'Dinner'];

        // Get all meal keys from the data and sort them logically
        const allMealPeriods = Object.keys(locationMeals).sort((a, b) => {
            let indexA = mealOrder.indexOf(a);
            let indexB = mealOrder.indexOf(b);
            if (indexA === -1) indexA = 99;
            if (indexB === -1) indexB = 99;
            return indexA - indexB;
        });

        let totalItemsInMess = 0;
        let filteredItemsInMess = 0;

        allMealPeriods.forEach(meal => {
            const categories = locationMeals[meal];
            if (!categories || Object.keys(categories).length === 0) return;

            let totalItemsInMeal = 0;
            let filteredItemsInMeal = 0;

            // Build filtered categories
            const filteredCategories = {};
            let hasItemsInMeal = false;

            for (const [catName, items] of Object.entries(categories)) {
                totalItemsInMeal += items.length;

                const filteredItems = items.filter(item => {
                    const ing = (item.ingredients || "").toLowerCase();
                    const name = (item.name || "").toLowerCase();
                    const textToSearch = name + " " + ing;
                    const itemTags = (item.tags || []).map(t => t.toLowerCase());

                    // Diet Exclude (If ANY matched, drop)
                    if (excludeDietTerms.length > 0) {
                        for (const term of excludeDietTerms) {
                            if (itemTags.some(t => t.includes(term))) {
                                return false;
                            }
                        }
                    }

                    // Diet Require (Must match ALL)
                    if (requireDietTerms.length > 0) {
                        for (const term of requireDietTerms) {
                            if (!itemTags.some(t => t.includes(term))) {
                                return false;
                            }
                        }
                    }

                    // Exclude check (if it contains ANY exclude term, drop it)
                    if (excludeTerms.length > 0) {
                        for (const term of excludeTerms) {
                            if (textToSearch.includes(term)) {
                                return false;
                            }
                        }
                    }

                    // Include check (Match ANY - OR logic)
                    if (includeTerms.length > 0) {
                        let matchesAny = false;
                        for (const term of includeTerms) {
                            if (textToSearch.includes(term)) {
                                matchesAny = true;
                                break;
                            }
                        }
                        if (!matchesAny) return false;
                    }

                    return true;
                });

                filteredItemsInMeal += filteredItems.length;

                if (filteredItems.length > 0) {
                    filteredCategories[catName] = filteredItems;
                    hasItemsInMeal = true;
                }
            }

            totalItemsInMess += totalItemsInMeal;
            filteredItemsInMess += filteredItemsInMeal;

            if (hasItemsInMeal || totalItemsInMeal > 0) {
                const mealTemplate = document.getElementById('meal-template').content.cloneNode(true);
                mealTemplate.querySelector('.meal-title').innerHTML = `${meal} <span style="font-size: 1rem; color: var(--text-muted); font-weight: normal; margin-left: 0.5rem;">(${filteredItemsInMeal} / ${totalItemsInMeal} items)</span>`;

                const mealCategories = mealTemplate.querySelector('.meal-categories');

                if (filteredItemsInMeal === 0) {
                    const emptyMsg = document.createElement('p');
                    emptyMsg.style.color = "var(--text-muted)";
                    emptyMsg.style.padding = "1rem";
                    emptyMsg.style.fontStyle = "italic";
                    emptyMsg.textContent = "All items in this meal were filtered out.";
                    mealCategories.appendChild(emptyMsg);
                } else {
                    for (const [catName, items] of Object.entries(filteredCategories)) {
                        const categoryTmpl = document.getElementById('category-template').content.cloneNode(true);
                        categoryTmpl.querySelector('.category-title').textContent = catName;

                        const grid = categoryTmpl.querySelector('.items-grid');

                        items.forEach(item => {
                            const itemTmpl = document.getElementById('item-template').content.cloneNode(true);
                            itemTmpl.querySelector('.item-name').textContent = item.name;

                            // Display Dietary Tags
                            if (item.tags && item.tags.length > 0) {
                                const tagsContainer = document.createElement('div');
                                tagsContainer.className = 'dietary-tags';
                                item.tags.forEach(tag => {
                                    const badge = document.createElement('span');
                                    badge.className = 'dietary-badge';
                                    badge.textContent = tag;
                                    tagsContainer.appendChild(badge);
                                });
                                const headerFlex = itemTmpl.querySelector('.item-header-flex');
                                headerFlex.parentNode.insertBefore(tagsContainer, headerFlex.nextSibling);
                            }

                            // Nutrition Preview
                            const nutPreview = itemTmpl.querySelector('.item-nutrition-preview');
                            if (nutPreview && item.nutrition) {
                                nutPreview.innerHTML = `<strong>${item.nutrition.calories} kcal</strong> | ${item.nutrition.protein}g P | ${item.nutrition.carbs}g C | ${item.nutrition.fat}g F`;
                            }

                            // Full Nutrition
                            const nutFull = itemTmpl.querySelector('.nutrition-full');
                            if (nutFull && item.nutrition) {
                                nutFull.innerHTML = `
                                <div>🔥 ${item.nutrition.calories} kcal</div>
                                <div>🥩 ${item.nutrition.protein}g Protein</div>
                                <div>🍞 ${item.nutrition.carbs}g Carbs</div>
                                <div>🥑 ${item.nutrition.fat}g Fat</div>
                            `;
                            }

                            // Ingredients handling
                            let shortIng = item.ingredients || "Ingredients info unavailable. Usually fresh or custom.";
                            if (shortIng.length > 150) {
                                shortIng = shortIng.substring(0, 150) + '...';
                            }
                            itemTmpl.querySelector('.ingredients-text').textContent = shortIng;

                            itemTmpl.querySelector('.nutrition-link').href = `https://nutrition.umd.edu/label.aspx?RecNumAndPort=${item.recNum}`;

                            // Check which meals this item is actually available in across the day
                            const itemAvailableIn = [];
                            allMealPeriods.forEach(mCheck => {
                                const cats = locationMeals[mCheck];
                                if (cats) {
                                    for (const arr of Object.values(cats)) {
                                        if (arr.some(i => i.recNum === item.recNum)) {
                                            itemAvailableIn.push(mCheck);
                                            break;
                                        }
                                    }
                                }
                            });

                            // Add to Meal Buttons - Dynamically create buttons for each available meal period
                            const addGroup = itemTmpl.querySelector('.meal-add-group');
                            addGroup.innerHTML = ''; // Clear hardcoded B/L/D fallback

                            itemAvailableIn.forEach(mealP => {
                                const addBtn = document.createElement('button');
                                addBtn.className = 'add-to-meal-btn';
                                addBtn.textContent = mealP === 'Brunch' ? 'Br' : mealP[0].toUpperCase();
                                addBtn.title = `Add to ${mealP}`;
                                addBtn.setAttribute('data-meal', mealP);
                                addBtn.setAttribute('data-recnum', item.recNum);

                                // Visual state
                                const isAdded = currentMeal.some(m => m.recNum === item.recNum && m.mealPeriod === mealP);
                                if (isAdded) {
                                    addBtn.innerHTML = '✓';
                                    addBtn.classList.add('added');
                                }

                                addBtn.addEventListener('click', (e) => {
                                    e.stopPropagation(); // prevent opening details
                                    const alreadyAdded = currentMeal.some(m => m.recNum === item.recNum && m.mealPeriod === mealP);
                                    if (!alreadyAdded) {
                                        currentMeal.push({ ...item, mealPeriod: mealP });
                                    } else {
                                        const indexToRemove = currentMeal.findIndex(m => m.recNum === item.recNum && m.mealPeriod === mealP);
                                        if (indexToRemove !== -1) currentMeal.splice(indexToRemove, 1);
                                    }
                                    updateMealCartUI();
                                });

                                addGroup.appendChild(addBtn);
                            });

                            // Card click handler to toggle ingredients
                            const card = itemTmpl.querySelector('.menu-item');
                            const details = itemTmpl.querySelector('.item-details');
                            card.addEventListener('click', (e) => {
                                // Prevent opening details if clicked on link or btn
                                if (e.target.tagName !== 'A' && e.target.tagName !== 'BUTTON') {
                                    details.classList.toggle('hidden');
                                }
                            });

                            grid.appendChild(itemTmpl);
                        });

                        mealCategories.appendChild(categoryTmpl);
                    }
                }

                menuContainer.appendChild(mealTemplate);
            }
        });

        if (summaryContainer) {
            if (totalItemsInMess > 0) {
                summaryContainer.innerHTML = `Showing <strong>${filteredItemsInMess}</strong> out of <strong>${totalItemsInMess}</strong> total items today at ${locationName}.`;
            } else {
                summaryContainer.innerHTML = '';
            }
        }

        // If an entire location has no items that fit
        if (menuContainer.children.length === 0) {
            menuContainer.innerHTML = '<p style="text-align:center; padding: 2rem;">No items found matching your specific filters for this location.</p>';
        }
    }

    // Tab events
    tabs.forEach(tab => {
        tab.addEventListener('click', () => {
            tabs.forEach(t => t.classList.remove('active'));
            tab.classList.add('active');
            currentLoc = tab.getAttribute('data-loc');
            renderMenu(currentLoc);
        });
    });

    // Run
    fetchMenu();
});
