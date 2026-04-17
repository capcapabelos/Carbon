// lib/nodes/code/python-runner-unavailable.error.ts

export class PythonRunnerUnavailableError extends Error {
  constructor(reason?: 'python' | 'venv') {
    let message: string;
    
    switch (reason) {
      case 'python':
        message = 'Python is not installed or not available in the system PATH.';
        break;
      case 'venv':
        message = 'Python virtual environment is not set up correctly.';
        break;
      default:
        message = 'Python runner is not available.';
    }
    
    super(message);
    this.name = 'PythonRunnerUnavailableError';
  }
}
