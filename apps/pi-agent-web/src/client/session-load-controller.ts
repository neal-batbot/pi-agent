export type SessionLoadToken = number;

export class SessionLoadController {
	private token = 0;

	begin(): SessionLoadToken {
		this.token += 1;
		return this.token;
	}

	isCurrent(token: SessionLoadToken): boolean {
		return token === this.token;
	}

	get currentToken(): SessionLoadToken {
		return this.token;
	}
}
