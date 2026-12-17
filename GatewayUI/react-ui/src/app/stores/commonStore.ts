import { makeAutoObservable, reaction } from "mobx";

export default class CommonStore {
	accessToken: string | null = window.localStorage.getItem('accessToken');
	appLoaded = false;
	isSidebarOpen = false;
	isSidebarCollapsed = window.localStorage.getItem('sidebarCollapsed') === 'true';
	darkMode: boolean = window.localStorage.getItem('darkMode') === 'true';

	constructor() {
		makeAutoObservable(this);
		reaction(
			() => this.accessToken,
			accessToken => {
				if (accessToken) {
					window.localStorage.setItem('accessToken', accessToken)
				} else {
					window.localStorage.removeItem('accessToken')
				}
			}
		)
		reaction(
			() => this.isSidebarCollapsed,
			collapsed => window.localStorage.setItem('sidebarCollapsed', String(collapsed))
		)
		reaction(
			() => this.darkMode,
			dark => {
				window.localStorage.setItem('darkMode', String(dark));
				if (dark) {
					document.documentElement.classList.add('dark');
				} else {
					document.documentElement.classList.remove('dark');
				}
			},
			{ fireImmediately: true }
		)
	}

	get getAccessToken() {
		return this.accessToken;
	}
	
	get isLoggedIn() {
		return !!this.accessToken;
	}

	setSidebarOpen = (value: boolean) => { this.isSidebarOpen = value };

	setSidebarCollapsed = (value: boolean) => { this.isSidebarCollapsed = value };

	setToken = (accessToken: string | null) => {
		if (accessToken) {
            localStorage.setItem("accessToken", accessToken);
        } else {
            localStorage.removeItem("accessToken");
        }
		this.accessToken = accessToken;
	}

	setAppLoaded = () => {
		this.appLoaded = true;
	}

	toggleDarkMode = () => {
		this.darkMode = !this.darkMode;
	}

	setDarkMode = (value: boolean) => {
		this.darkMode = value;
	}
}