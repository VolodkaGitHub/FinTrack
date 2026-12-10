package com.fintrack.user;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Optional;

public interface UserRepository extends JpaRepository<User, Long> {

    Optional<User> findByEmail(String email);

    Optional<User> findByGoogleId(String googleId);

    /** Валюта обліку користувача для текстів сповіщень. */
    default String currencyOf(Long userId) {
        return findById(userId).map(User::getCurrency).orElse(User.DEFAULT_CURRENCY);
    }
}
