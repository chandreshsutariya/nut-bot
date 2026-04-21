document.addEventListener('DOMContentLoaded', () => {
    const API_URL = "http://localhost:8000/api/menu";
    
    const loader = document.getElementById('loader');
    const content = document.getElementById('content');
    const menuContainer = document.getElementById('menu-container');
    const tabs = document.querySelectorAll('.tab-btn');
    const currentDateEl = document.getElementById('current-date');

    let menuData = null;
    let currentLoc = "South Campus";

    // Format date beautifully
    const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
    currentDateEl.textContent = new Date().toLocaleDateString(undefined, options);

    const includeInput = document.getElementById('include-filter');
    const excludeInput = document.getElementById('exclude-filter');
    const includeContainer = document.getElementById('include-tags-container');
    const excludeContainer = document.getElementById('exclude-tags-container');

    let includeTerms = [];
    let excludeTerms = [];

    function renderTags() {
        // Clear existing tags (keep only the input)
        includeContainer.querySelectorAll('.filter-tag').forEach(e => e.remove());
        excludeContainer.querySelectorAll('.filter-tag').forEach(e => e.remove());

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

    includeInput.addEventListener('keydown', (e) => handleTagInput(e, 'include'));
    excludeInput.addEventListener('keydown', (e) => handleTagInput(e, 'exclude'));

    // Handle tag deletion
    document.addEventListener('click', (e) => {
        if (e.target.tagName === 'SPAN' && e.target.parentElement.classList.contains('filter-tag')) {
            const index = e.target.getAttribute('data-index');
            const type = e.target.getAttribute('data-type');
            if (type === 'include') {
                includeTerms.splice(index, 1);
            } else {
                excludeTerms.splice(index, 1);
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

        ['Breakfast', 'Lunch', 'Dinner'].forEach(meal => {
            const categories = locationMeals[meal];
            if (!categories || Object.keys(categories).length === 0) return;
            
            // Build filtered categories
            const filteredCategories = {};
            let hasItemsInMeal = false;

            for (const [catName, items] of Object.entries(categories)) {
                const filteredItems = items.filter(item => {
                    const ing = (item.ingredients || "").toLowerCase();
                    const name = (item.name || "").toLowerCase();
                    const textToSearch = name + " " + ing;
                    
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

                if (filteredItems.length > 0) {
                    filteredCategories[catName] = filteredItems;
                    hasItemsInMeal = true;
                }
            }

            if (hasItemsInMeal) {
                const mealTemplate = document.getElementById('meal-template').content.cloneNode(true);
                mealTemplate.querySelector('.meal-title').textContent = meal;
                
                const mealCategories = mealTemplate.querySelector('.meal-categories');
                
                for (const [catName, items] of Object.entries(filteredCategories)) {
                    const categoryTmpl = document.getElementById('category-template').content.cloneNode(true);
                    categoryTmpl.querySelector('.category-title').textContent = catName;
                    
                    const grid = categoryTmpl.querySelector('.items-grid');
                    
                    items.forEach(item => {
                        const itemTmpl = document.getElementById('item-template').content.cloneNode(true);
                        itemTmpl.querySelector('.item-name').textContent = item.name;
                        
                        // Ingredients handling
                        let shortIng = item.ingredients || "Ingredients info unavailable. Usually fresh or custom.";
                        if (shortIng.length > 150) {
                            shortIng = shortIng.substring(0, 150) + '...';
                        }
                        itemTmpl.querySelector('.ingredients-text').textContent = shortIng;
                        
                        itemTmpl.querySelector('.nutrition-link').href = `https://nutrition.umd.edu/label.aspx?RecNumAndPort=${item.recNum}`;
                        
                        // Card click handler to toggle ingredients
                        const card = itemTmpl.querySelector('.menu-item');
                        const details = itemTmpl.querySelector('.item-details');
                        card.addEventListener('click', (e) => {
                            // Prevent opening details if clicked on link
                            if (e.target.tagName !== 'A') {
                                details.classList.toggle('hidden');
                            }
                        });
                        
                        grid.appendChild(itemTmpl);
                    });
                    
                    mealCategories.appendChild(categoryTmpl);
                }
                
                menuContainer.appendChild(mealTemplate);
            }
        });
        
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
