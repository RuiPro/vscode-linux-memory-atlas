#include <iostream>

int global_initialized = 42;
int global_zero;
const char readonly_text[] = "Hello, World!";

int main() {
    static int static_initialized = 7;
    static int static_zero;
    int a = 99;
    int* ptr = new int(123456);
    *ptr = 987654;
    ++a;
    const int res = a * *ptr;

    std::cout << readonly_text << '\n';  // BREAKPOINT: all variables above are initialized.
    std::cout << "a=" << a << ", *ptr=" << *ptr << ", res=" << res << '\n';
    std::cout << "globals=" << global_initialized << ',' << global_zero
              << ", statics=" << static_initialized << ',' << static_zero << '\n';

    delete ptr;
    return 0;
}
