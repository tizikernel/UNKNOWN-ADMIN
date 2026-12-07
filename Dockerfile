FROM php:8.3-apache

RUN apt-get update \
    && apt-get install -y --no-install-recommends libcurl4-openssl-dev \
    && docker-php-ext-install curl \
    && a2enmod rewrite headers \
    && printf 'expose_php=Off\n' > /usr/local/etc/php/conf.d/zz-hardening.ini \
    && rm -rf /var/lib/apt/lists/*

COPY public/ /var/www/html/
COPY app/ /var/www/app/
COPY docker/start-apache.sh /usr/local/bin/start-apache.sh
COPY docker/apache-allowoverride.conf /etc/apache2/conf-available/allowoverride.conf

RUN a2enconf allowoverride \
    && chmod 0755 /usr/local/bin/start-apache.sh \
    && chown -R www-data:www-data /var/www/html /var/www/app

EXPOSE 10000
ENTRYPOINT ["/usr/local/bin/start-apache.sh"]
